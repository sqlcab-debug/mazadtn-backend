import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';

/** Politiques de déploiement canary (Phase 3). */
export enum CanaryPolicy {
  OFF = 'OFF',
  INTERNAL_ONLY = 'INTERNAL_ONLY',
  CANARY_1_PERCENT = 'CANARY_1_PERCENT',
  CANARY_5_PERCENT = 'CANARY_5_PERCENT',
  CANARY_10_PERCENT = 'CANARY_10_PERCENT',
  CANARY_CUSTOM = 'CANARY_CUSTOM',
  GENERAL_AVAILABILITY = 'GENERAL_AVAILABILITY',
}

/**
 * CanaryPolicyService — le moteur sait dans quel mode il fonctionne (Phase 3). Dérive la
 * politique effective d'une feature à partir de l'état de l'expérience + de la whitelist.
 * LECTURE SEULE (dérivation). Ne modifie rien.
 */
@Injectable()
export class CanaryPolicyService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
  ) {}

  private policyForTraffic(traffic: number, hasWhitelist: boolean): CanaryPolicy {
    if (traffic >= 100) return CanaryPolicy.GENERAL_AVAILABILITY;
    if (traffic === 10) return CanaryPolicy.CANARY_10_PERCENT;
    if (traffic === 5) return CanaryPolicy.CANARY_5_PERCENT;
    if (traffic === 1) return CanaryPolicy.CANARY_1_PERCENT;
    if (traffic === 0) return hasWhitelist ? CanaryPolicy.INTERNAL_ONLY : CanaryPolicy.OFF;
    return CanaryPolicy.CANARY_CUSTOM;
  }

  /** Politique effective d'une feature. */
  async current(featureKey = 'homepage_recommended'): Promise<any> {
    const enabled = await this.config.isEnabled();
    const placements = await this.config.isPlacementsEnabled();
    const experiments = await this.config.isExperimentsEnabled();
    const testers = await this.config.internalTesters();
    const hasWhitelist = testers.length > 0;

    let exp: any = null;
    try {
      exp = (await this.ds.query(
        `SELECT key, status, traffic_percent FROM mazadtn.growth_experiments WHERE feature_key=$1 ORDER BY started_at DESC NULLS LAST LIMIT 1`,
        [featureKey]))?.[0] ?? null;
    } catch { exp = null; }

    let policy: CanaryPolicy = CanaryPolicy.OFF;
    if (enabled && placements && experiments && exp?.status === 'running') {
      policy = this.policyForTraffic(Number(exp.traffic_percent), hasWhitelist);
    } else if (hasWhitelist && exp?.status === 'running' && Number(exp.traffic_percent) === 0) {
      policy = CanaryPolicy.INTERNAL_ONLY;
    }

    return {
      featureKey,
      policy,
      experiment: exp ? { key: exp.key, status: exp.status, trafficPercent: Number(exp.traffic_percent) } : null,
      flags: { growth: enabled, placements, experiments },
      whitelist: { active: hasWhitelist, count: testers.length },
      publicExposed: policy !== CanaryPolicy.OFF && policy !== CanaryPolicy.INTERNAL_ONLY,
    };
  }

  /** Toutes les politiques possibles (référentiel). */
  list() {
    return Object.values(CanaryPolicy).map((p) => ({
      policy: p,
      description: {
        OFF: 'Aucun affichage (expérience non running ou plateforme OFF).',
        INTERNAL_ONLY: 'Seuls les testeurs internes (whitelist) voient les recommandations. Public : rien.',
        CANARY_1_PERCENT: '1 % du trafic public + testeurs internes.',
        CANARY_5_PERCENT: '5 % du trafic public.',
        CANARY_10_PERCENT: '10 % du trafic public.',
        CANARY_CUSTOM: 'Pourcentage personnalisé.',
        GENERAL_AVAILABILITY: '100 % — disponibilité générale.',
      }[p],
    }));
  }
}
