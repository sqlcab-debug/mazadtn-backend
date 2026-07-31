import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { AudienceService } from './audience.service';
import { TrafficSplitterService } from './traffic-splitter.service';
import { CONTROL_VARIANT, ExperimentStatus, SubjectContext, subjectKey } from '../growth-experiments.constants';

export interface FeatureDecision {
  feature: string;
  enabled: boolean;
  variant: string;
  experimentKey: string | null;
  reason: string;
  shadow: boolean;
}

/**
 * FeatureDecisionService — **API OFFICIELLE des consommateurs** (Phase 10).
 *
 * Répond à « is feature enabled for this user? » SANS que le consommateur connaisse
 * l'expérimentation. 100 % DÉTERMINISTE et STABLE. Gaté : si la plateforme est OFF (ou
 * aucune expérience « running »), renvoie TOUJOURS le défaut (control / disabled) → aucun
 * changement visible. Persiste l'affectation (stabilité) + trace. Ne lève jamais.
 */
@Injectable()
export class FeatureDecisionService {
  private readonly logger = new Logger('FeatureDecision');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly audience: AudienceService,
    private readonly splitter: TrafficSplitterService,
  ) {}

  private control(feature: string, reason: string, expKey: string | null = null): FeatureDecision {
    return { feature, enabled: false, variant: CONTROL_VARIANT, experimentKey: expKey, reason, shadow: true };
  }

  /** Décision de feature pour un sujet. Défaut = désactivé (control). */
  async decide(feature: string, ctx: SubjectContext): Promise<FeatureDecision> {
    try {
      // 1) GATE plateforme.
      if (!(await this.config.isEnabled())) return this.control(feature, 'growth_off');
      if (!(await this.config.isExperimentsEnabled())) return this.control(feature, 'platform_off');

      // 2) Expérience « running » pour ce feature (la plus récente).
      const exps = await this.ds.query(
        `SELECT id, key, traffic_percent, default_variant FROM mazadtn.growth_experiments
         WHERE feature_key=$1 AND status=$2 ORDER BY started_at DESC NULLS LAST LIMIT 1`,
        [feature, ExperimentStatus.RUNNING],
      );
      const exp = exps?.[0];
      if (!exp) return this.control(feature, 'no_running_experiment');

      const sk = subjectKey(ctx);

      // 2bis) WHITELIST (G2.3) — les testeurs internes voient la variante « treatment »
      // même si le rollout global est à 0 %. AUCUN autre utilisateur n'est concerné.
      if (await this.config.isInternalTester(ctx)) {
        const variants = await this.ds.query(
          `SELECT key, weight, is_control FROM mazadtn.growth_experiment_variants WHERE experiment_id=$1`, [exp.id]);
        const treatment = (variants ?? []).find((v: any) => !v.is_control && v.key !== CONTROL_VARIANT);
        const variant = treatment?.key || 'treatment';
        return { feature, enabled: true, variant, experimentKey: exp.key, reason: 'internal_tester', shadow: true };
      }

      // 3) Affectation stable déjà persistée ?
      const existing = await this.ds.query(
        `SELECT variant_key, in_traffic FROM mazadtn.growth_experiment_assignments
         WHERE experiment_id=$1 AND subject_key=$2`,
        [exp.id, sk],
      );
      if (existing?.length) {
        const a = existing[0];
        return {
          feature, enabled: a.in_traffic && a.variant_key !== CONTROL_VARIANT,
          variant: a.variant_key, experimentKey: exp.key, reason: 'assigned_cached', shadow: true,
        };
      }

      // 4) Audience.
      const audiences = await this.ds.query(
        `SELECT audience_type, config FROM mazadtn.growth_experiment_audiences WHERE experiment_id=$1`, [exp.id]);
      if (!this.audience.matches(ctx, audiences ?? [])) {
        await this.persist(exp.id, sk, CONTROL_VARIANT, false, null);
        return this.control(feature, 'audience_excluded', exp.key);
      }

      // 5) Trafic (déterministe).
      const { in: inTraffic, bucket } = this.splitter.inTraffic(exp.key, sk, Number(exp.traffic_percent));
      if (!inTraffic) {
        await this.persist(exp.id, sk, exp.default_variant || CONTROL_VARIANT, false, bucket);
        return this.control(feature, 'out_of_traffic', exp.key);
      }

      // 6) Variante (stable, pondérée).
      const variants = await this.ds.query(
        `SELECT key, weight, is_control FROM mazadtn.growth_experiment_variants WHERE experiment_id=$1`, [exp.id]);
      const variant = this.splitter.pickVariant(exp.key, sk, variants ?? []);
      await this.persist(exp.id, sk, variant, true, bucket);

      return {
        feature, enabled: variant !== CONTROL_VARIANT, variant, experimentKey: exp.key,
        reason: 'assigned', shadow: true,
      };
    } catch (e: any) {
      this.logger.warn(`decide(${feature}) échec (non bloquant): ${e?.message}`);
      return this.control(feature, 'error');
    }
  }

  /** Raccourci booléen pour les consommateurs. */
  async isEnabled(feature: string, ctx: SubjectContext): Promise<boolean> {
    return (await this.decide(feature, ctx)).enabled;
  }

  private async persist(expId: string, sk: string, variant: string, inTraffic: boolean, bucket: number | null): Promise<void> {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_experiment_assignments (experiment_id, subject_key, variant_key, in_traffic, bucket, shadow)
         VALUES ($1,$2,$3,$4,$5,true)
         ON CONFLICT (experiment_id, subject_key) DO NOTHING`,
        [expId, sk, variant, inTraffic, bucket],
      );
    } catch {
      /* non bloquant — la décision reste déterministe même sans persistance */
    }
  }
}
