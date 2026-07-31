import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ExperimentStateService } from './experiment-state.service';
import {
  ALL_AUDIENCE_TYPES, CONTROL_VARIANT, ExperimentStatus, TRAFFIC_STEPS,
} from '../growth-experiments.constants';

export interface CreateExperimentInput {
  key: string;
  name: string;
  description?: string;
  featureKey: string;
  trafficPercent?: number;
  variants?: Array<{ key: string; name?: string; weight?: number; isControl?: boolean; config?: any }>;
  audiences?: Array<{ audienceType: string; config?: any }>;
  guardrails?: Array<{ metricKey: string; threshold: number; direction?: string; action?: string }>;
}

/**
 * ExperimentService — cycle de vie des expériences (Phase 3). CRUD + transitions d'état +
 * start-shadow / pause / rollback. AUCUNE activation réelle : une expérience « running »
 * reste SHADOW. Toutes les mutations sont auditées. Ne modifie aucun moteur existant.
 */
@Injectable()
export class ExperimentService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly state: ExperimentStateService,
  ) {}

  private async audit(action: string, actorId: string | null, target: string | null, details: any) {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_experiment_audit (action, actor_id, target, details) VALUES ($1,$2,$3,$4)`,
        [action, actorId, target, JSON.stringify(details ?? {})]);
    } catch { /* non bloquant */ }
  }

  list() {
    return this.ds.query(
      `SELECT id, key, name, feature_key, status, traffic_percent, default_variant, started_at, created_at
       FROM mazadtn.growth_experiments ORDER BY created_at DESC LIMIT 200`);
  }

  async getOne(id: string) {
    const exp = (await this.ds.query(`SELECT * FROM mazadtn.growth_experiments WHERE id=$1`, [id]))?.[0];
    if (!exp) throw new NotFoundException('Expérience introuvable.');
    const [variants, audiences, guardrails] = await Promise.all([
      this.ds.query(`SELECT key, name, weight, is_control, config FROM mazadtn.growth_experiment_variants WHERE experiment_id=$1`, [id]),
      this.ds.query(`SELECT audience_type, config FROM mazadtn.growth_experiment_audiences WHERE experiment_id=$1`, [id]),
      this.ds.query(`SELECT metric_key, threshold, direction, action, triggered_at, last_value FROM mazadtn.growth_experiment_guardrails WHERE experiment_id=$1`, [id]),
    ]);
    return { ...exp, variants, audiences, guardrails };
  }

  async create(dto: CreateExperimentInput, actorId: string | null) {
    if (!dto?.key || !dto?.name || !dto?.featureKey) throw new BadRequestException('key, name, featureKey requis.');
    const traffic = dto.trafficPercent ?? 0;
    if (traffic < 0 || traffic > 100) throw new BadRequestException('trafficPercent doit être dans [0,100].');

    // Variantes : au moins control + une variante ; sinon control seul.
    const variants = (dto.variants && dto.variants.length)
      ? dto.variants
      : [{ key: CONTROL_VARIANT, name: 'Control', weight: 50, isControl: true }, { key: 'treatment', name: 'Treatment', weight: 50 }];
    if (!variants.some((v) => v.isControl || v.key === CONTROL_VARIANT)) {
      variants.push({ key: CONTROL_VARIANT, name: 'Control', weight: 50, isControl: true });
    }
    for (const a of dto.audiences ?? []) {
      if (!ALL_AUDIENCE_TYPES.includes(a.audienceType)) {
        throw new BadRequestException(`audienceType invalide: ${a.audienceType}`);
      }
    }

    let exp: any;
    try {
      exp = (await this.ds.query(
        `INSERT INTO mazadtn.growth_experiments (key, name, description, feature_key, status, traffic_percent, default_variant, created_by)
         VALUES ($1,$2,$3,$4,'draft',$5,$6,$7)
         RETURNING id, key, status`,
        [dto.key, dto.name, dto.description ?? null, dto.featureKey, traffic, CONTROL_VARIANT, actorId]))?.[0];
    } catch (e: any) {
      throw new BadRequestException(`Création impossible (clé déjà utilisée ?): ${e?.message}`);
    }

    for (const v of variants) {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_experiment_variants (experiment_id, key, name, weight, is_control, config)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (experiment_id, key) DO NOTHING`,
        [exp.id, v.key, v.name ?? v.key, v.weight ?? 50, !!v.isControl || v.key === CONTROL_VARIANT, JSON.stringify(v.config ?? {})]);
    }
    for (const a of dto.audiences ?? []) {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_experiment_audiences (experiment_id, audience_type, config) VALUES ($1,$2,$3)`,
        [exp.id, a.audienceType, JSON.stringify(a.config ?? {})]);
    }
    for (const g of dto.guardrails ?? []) {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_experiment_guardrails (experiment_id, metric_key, threshold, direction, action)
         VALUES ($1,$2,$3,$4,$5)`,
        [exp.id, g.metricKey, g.threshold, g.direction ?? 'above', g.action ?? 'rollback']);
    }
    await this.history(exp.id, null, ExperimentStatus.DRAFT, 'created');
    await this.audit('experiment_create', actorId, exp.id, { key: dto.key, featureKey: dto.featureKey, traffic });
    return this.getOne(exp.id);
  }

  async update(id: string, patch: Partial<{ name: string; description: string; trafficPercent: number }>, actorId: string | null) {
    const exp = (await this.ds.query(`SELECT status FROM mazadtn.growth_experiments WHERE id=$1`, [id]))?.[0];
    if (!exp) throw new NotFoundException('Expérience introuvable.');
    if (this.state.isTerminal(exp.status)) throw new BadRequestException('Expérience terminée : non modifiable.');
    const sets: string[] = []; const params: any[] = []; let i = 1;
    if (patch.name !== undefined) { sets.push(`name=$${i++}`); params.push(patch.name); }
    if (patch.description !== undefined) { sets.push(`description=$${i++}`); params.push(patch.description); }
    if (patch.trafficPercent !== undefined) {
      if (patch.trafficPercent < 0 || patch.trafficPercent > 100) throw new BadRequestException('trafficPercent invalide.');
      sets.push(`traffic_percent=$${i++}`); params.push(patch.trafficPercent);
    }
    if (!sets.length) return this.getOne(id);
    sets.push(`updated_at=NOW()`); params.push(id);
    await this.ds.query(`UPDATE mazadtn.growth_experiments SET ${sets.join(', ')} WHERE id=$${i}`, params);
    await this.audit('experiment_update', actorId, id, patch);
    return this.getOne(id);
  }

  /** Transition d'état générique (validée). */
  private async transition(id: string, to: ExperimentStatus, reason: string, actorId: string | null) {
    const exp = (await this.ds.query(`SELECT status FROM mazadtn.growth_experiments WHERE id=$1`, [id]))?.[0];
    if (!exp) throw new NotFoundException('Expérience introuvable.');
    if (!this.state.canTransition(exp.status, to)) {
      throw new BadRequestException(`Transition invalide ${exp.status} → ${to}`);
    }
    const startCol = to === ExperimentStatus.RUNNING ? ', started_at=COALESCE(started_at, NOW())' : '';
    const endCol = (to === ExperimentStatus.COMPLETED || to === ExperimentStatus.CANCELLED) ? ', ended_at=NOW()' : '';
    await this.ds.query(`UPDATE mazadtn.growth_experiments SET status=$2, updated_at=NOW()${startCol}${endCol} WHERE id=$1`, [id, to]);
    await this.history(id, exp.status, to, reason);
    await this.audit(`experiment_${to}`, actorId, id, { from: exp.status, reason });
    return this.getOne(id);
  }

  /** Démarre l'expérience EN SHADOW (running). Aucune activation réelle. */
  startShadow(id: string, actorId: string | null) {
    return this.transition(id, ExperimentStatus.RUNNING, 'start_shadow', actorId);
  }
  pause(id: string, actorId: string | null) {
    return this.transition(id, ExperimentStatus.PAUSED, 'manual_pause', actorId);
  }
  cancel(id: string, actorId: string | null) {
    return this.transition(id, ExperimentStatus.CANCELLED, 'manual_cancel', actorId);
  }

  /** Rollback : repli immédiat sur control (met en pause) + trace. Réversible. */
  async rollback(id: string, reason: string, actorId: string | null) {
    const exp = (await this.ds.query(`SELECT status FROM mazadtn.growth_experiments WHERE id=$1`, [id]))?.[0];
    if (!exp) throw new NotFoundException('Expérience introuvable.');
    // Depuis running/paused → paused (les sujets retombent sur control via decide()).
    if (exp.status === ExperimentStatus.RUNNING || exp.status === ExperimentStatus.PAUSED) {
      await this.ds.query(`UPDATE mazadtn.growth_experiments SET status='paused', updated_at=NOW() WHERE id=$1`, [id]);
      await this.history(id, exp.status, ExperimentStatus.PAUSED, `rollback: ${reason}`);
    }
    await this.audit('experiment_rollback', actorId, id, { reason, previous: exp.status });
    return { id, rolledBack: true, reason, status: 'paused' };
  }

  /** Résultats : métriques par variante + répartition + guard rails. */
  async results(id: string) {
    const exp = await this.getOne(id);
    const [metrics, distribution] = await Promise.all([
      this.ds.query(
        `SELECT DISTINCT ON (variant_key, metric_key) variant_key, metric_key, value, computed_at
         FROM mazadtn.growth_experiment_metrics WHERE experiment_id=$1
         ORDER BY variant_key, metric_key, computed_at DESC`, [id]),
      this.ds.query(
        `SELECT variant_key, COUNT(*) AS subjects, COUNT(*) FILTER (WHERE in_traffic) AS in_traffic
         FROM mazadtn.growth_experiment_assignments WHERE experiment_id=$1 GROUP BY variant_key`, [id]),
    ]);
    return { experiment: exp, metrics, distribution };
  }

  private async history(id: string, from: string | null, to: string, reason: string) {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_experiment_history (experiment_id, from_status, to_status, reason) VALUES ($1,$2,$3,$4)`,
        [id, from, to, reason]);
    } catch { /* non bloquant */ }
  }
}
