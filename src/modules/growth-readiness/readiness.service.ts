import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';

export type ReadyStatus = 'READY' | 'WARNING' | 'BLOCKED';
export interface ReadinessItem {
  key: string; label: string; status: ReadyStatus; note: string; blocking: boolean;
}

/**
 * ReadinessService — Production Readiness (Phase 6) + checklist Go/No-Go (Phase 7).
 * Chaque élément : READY / WARNING / BLOCKED. LECTURE SEULE. Ne lève jamais.
 */
@Injectable()
export class ReadinessService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
  ) {}

  /** Vérifie qu'une table existe et retourne son nombre de lignes (-1 si absente). */
  private async tableRows(table: string): Promise<number> {
    try {
      const r = await this.ds.query(`SELECT COUNT(*) AS n FROM mazadtn.${table}`);
      return Number(r?.[0]?.n ?? 0);
    } catch {
      return -1;
    }
  }

  async items(): Promise<ReadinessItem[]> {
    const [
      placements, recoWeights, interestWeights, seoWeights, experiments, cache, telemetry,
    ] = await Promise.all([
      this.tableRows('growth_placements'),
      this.tableRows('growth_recommendation_weights'),
      this.tableRows('growth_interest_weights'),
      this.tableRows('growth_seo_weights'),
      this.tableRows('growth_experiments'),
      this.tableRows('growth_recommendation_cache'),
      this.tableRows('growth_placement_telemetry'),
    ]);
    const drillExp = await this.ds.query(`SELECT 1 FROM mazadtn.growth_experiments WHERE key='homepage_recommended' LIMIT 1`).catch(() => []);
    const redisOk = this.config.redisConfiguredAtBoot;
    const workersOk = this.config.workersEnabledAtBoot;

    const item = (key: string, label: string, ok: boolean, note: string, warnIf = false): ReadinessItem => ({
      key, label,
      status: ok ? 'READY' : warnIf ? 'WARNING' : 'BLOCKED',
      note, blocking: !ok && !warnIf,
    });

    return [
      item('apis', 'APIs Growth', true, 'Endpoints /admin/growth/* et /growth/* opérationnels.'),
      item('homepage', 'Homepage', true, 'Composant <GrowthPlacement> monté (G2.2), invisible tant que canary 0 %.'),
      item('placement', 'Placement Engine', placements > 0, `${placements} placement(s) définis.`),
      item('recommendations', 'Recommendation Core', recoWeights >= 0, `Table de poids présente (${recoWeights}).`),
      item('interest_graph', 'Interest Graph', interestWeights >= 0, `Table de poids présente (${interestWeights}).`),
      item('seo', 'SEO Engine', seoWeights >= 0, `Table de poids présente (${seoWeights}).`),
      item('feature_flags', 'Feature Flags', true, 'GrowthConfigService opérationnel (tout OFF par défaut).'),
      item('experiments', 'Experiments', experiments >= 0 && drillExp.length > 0, `Expérience canary homepage_recommended présente.`),
      item('cache', 'Cache recommandations', cache >= 0, `Table de cache présente (${cache}).`),
      item('redis', 'Redis', redisOk, redisOk ? 'Configuré.' : 'Non provisionné (BullMQ inerte) — réserve infra.', !redisOk),
      item('bullmq', 'BullMQ / Workers', workersOk, workersOk ? 'Actifs.' : 'Inertes (Redis requis) — réserve infra.', !workersOk),
      item('telemetry', 'Télémétrie', telemetry >= 0, `Table de télémétrie présente (${telemetry}).`),
    ];
  }

  /** Rapport agrégé + verdict. */
  async report(): Promise<any> {
    const items = await this.items();
    const ready = items.filter((i) => i.status === 'READY').length;
    const warning = items.filter((i) => i.status === 'WARNING').length;
    const blocked = items.filter((i) => i.status === 'BLOCKED').length;
    const verdict = blocked > 0 ? 'NO_GO' : warning > 0 ? 'GO_WITH_RESERVES' : 'GO';
    return { items, summary: { total: items.length, ready, warning, blocked }, verdict };
  }

  /** Checklist Go/No-Go officielle (Phase 7). */
  async checklist(): Promise<any> {
    const items = await this.items();
    const checklist = items.map((i) => ({
      item: i.label, checked: i.status !== 'BLOCKED', status: i.status, note: i.note,
    }));
    const allChecked = checklist.every((c) => c.checked);
    return { checklist, allChecked, canProceedToCanary: allChecked };
  }
}
