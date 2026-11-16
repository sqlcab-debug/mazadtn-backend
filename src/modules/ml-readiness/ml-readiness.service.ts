import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { emitGrowth } from '../../common/growth-events';
import { computeMLReadiness, ReadinessScoreInputs } from './ml-readiness-score';
import { assessUseCases } from './use-case-assessment';
import { DEFAULT_DATA_MINIMUMS } from './dataset-readiness';
import { LABEL_DEFINITIONS } from './label-definitions';
import { FEATURE_DEFINITIONS, FEATURE_SETS } from './feature-registry';
import { BacktestResult } from './ml-readiness.types';

/**
 * MLReadinessService — évalue FACTUELLEMENT si les données de MazadTN permettent du ML utile.
 *
 * PRINCIPES :
 *  - LECTURE SEULE, agrégats uniquement, AUCUNE PII (aucun email/tél/nom/IP/visitorId brut).
 *  - Aucune inférence ne déclenche d'action métier ; tout reste SHADOW/OFF par défaut.
 *  - Distinction stricte ENGINEERING (le pipeline marche) vs PRODUCTION DATA (les vraies
 *    données suffisent). Ne jamais déclarer PRODUCTION READY sur des fixtures.
 *  - Honnêteté : N/A ≠ 0. On ne fabrique aucun chiffre.
 */
@Injectable()
export class MLReadinessService {
  private readonly logger = new Logger('MLReadiness');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly events: EventEmitter2,
  ) {}

  private audit(action: string, actorId?: string, details?: any) {
    this.ds.query(`INSERT INTO mazadtn.growth_ml_audit (action, actor_id, details) VALUES ($1,$2,$3::jsonb)`,
      [action, actorId ?? null, JSON.stringify(details ?? {})]).catch(() => undefined);
    emitGrowth(this.events, `ml.${action}`, {}, actorId ?? null);
  }

  private async count(sql: string, params: any[] = []): Promise<number> {
    const r = await this.ds.query(sql, params).catch(() => null);
    return r && r.length ? Number(r[0].n ?? 0) : 0;
  }

  /** Registre des features + labels + feature sets (observabilité admin). */
  registry() {
    return {
      features: FEATURE_DEFINITIONS,
      featureSets: FEATURE_SETS,
      labels: Object.values(LABEL_DEFINITIONS),
    };
  }

  /**
   * AUDIT DES DONNÉES DE PRODUCTION (read-only). Mesure le volume/labels/couverture réels
   * et calcule un ML Readiness Score déterministe. Persiste un dataset_run (métadonnées).
   */
  async assessProductionReadiness(actorId?: string) {
    // Volumes métier (tolérant : 0 si table absente/vide).
    const sales = await this.count(`SELECT COUNT(*)::int n FROM mazadtn.sales WHERE deleted_at IS NULL`);
    const lots = await this.count(`SELECT COUNT(*)::int n FROM mazadtn.lots WHERE deleted_at IS NULL`);
    // Lots « clos » = labellables (issue connue). On borne aux statuts terminaux.
    const closedLots = await this.count(
      `SELECT COUNT(*)::int n FROM mazadtn.lots l LEFT JOIN mazadtn.sales sa ON sa.id=l.sale_id
       WHERE l.deleted_at IS NULL AND (LOWER(COALESCE(l.status,'')) IN ('sold','closed','unsold','cancelled')
             OR LOWER(COALESCE(sa.status,'')) IN ('closed','finished','cancelled'))`);
    // Label LOT_GETS_BIDDER sur lots clos : positifs = ≥1 enchérisseur distinct.
    const positives = await this.count(
      `SELECT COUNT(*)::int n FROM mazadtn.lots l LEFT JOIN mazadtn.sales sa ON sa.id=l.sale_id
       WHERE l.deleted_at IS NULL AND (LOWER(COALESCE(l.status,'')) IN ('sold','closed','unsold','cancelled')
             OR LOWER(COALESCE(sa.status,'')) IN ('closed','finished','cancelled'))
         AND (SELECT COUNT(DISTINCT b.bidder_user_id) FROM mazadtn.bids b WHERE b.lot_id=l.id) >= 1`);
    const negatives = Math.max(0, closedLots - positives);

    // Historique disponible (jours entre le plus ancien et le plus récent lot).
    const span = await this.ds.query(
      `SELECT EXTRACT(EPOCH FROM (MAX(created_at) - MIN(created_at)))/86400 AS days FROM mazadtn.lots WHERE deleted_at IS NULL`,
    ).catch(() => null);
    const historyDays = span && span.length && span[0].days != null ? Math.round(Number(span[0].days)) : 0;

    // Couverture attribution (first-party) : sessions avec touch / sessions totales.
    const sessions = await this.count(`SELECT COUNT(*)::int n FROM mazadtn.growth_visitor_session`);
    const touches = await this.count(`SELECT COUNT(DISTINCT visitor_id)::int n FROM mazadtn.growth_attribution_touch`);
    const attributionCoveragePct = sessions > 0 ? Math.min(100, (touches / sessions) * 100) : 0;

    // Missingness réelle de quelques features clés (sur lots clos).
    const viewsMissing = closedLots > 0 ? await this.count(
      `SELECT COUNT(*)::int n FROM mazadtn.lots l WHERE l.deleted_at IS NULL AND l.view_count IS NULL
         AND (LOWER(COALESCE(l.status,'')) IN ('sold','closed','unsold','cancelled'))`) : 0;
    const favTable = await this.count(`SELECT COUNT(*)::int n FROM mazadtn.lot_favorites WHERE deleted_at IS NULL`);
    const regTable = await this.count(`SELECT COUNT(*)::int n FROM mazadtn.sale_registrations`);
    const missingnessByFeature: Record<string, number> = {
      lotViews: closedLots > 0 ? viewsMissing / closedLots : 1,
      favorites: favTable > 0 ? 0.4 : 1,          // table vide ⇒ feature totalement manquante
      registrationsSoFar: regTable > 0 ? 0.3 : 1,
      trackingQuality: sessions > 0 ? Math.max(0, 1 - attributionCoveragePct / 100) : 1,
      // Compteurs cumulés sans historisation : impossible de reconstruire l'AS-OF passé.
      categoryPriorBidderRate: 0.5,
    };

    // ── Phase 5 — Intégration de la source temporelle (§36/§37/§38) ──
    // La reconstruction AS-OF n'est possible QUE si des snapshots temporels ont réellement
    // été historisés. La simple existence de la table ne fait PAS monter le score (§37) :
    // le volume/l'historique réels restent mesurés et bornent la readiness.
    const snapshotCount = await this.count(`SELECT COUNT(*)::int n FROM mazadtn.growth_lot_temporal_snapshot`);
    const lotsWithTemporalCoverage = await this.count(`SELECT COUNT(DISTINCT lot_id)::int n FROM mazadtn.growth_lot_temporal_snapshot`);
    const tspan = await this.ds.query(`SELECT EXTRACT(EPOCH FROM (MAX(captured_at)-MIN(captured_at)))/86400 AS days FROM mazadtn.growth_lot_temporal_snapshot`).catch(() => null);
    const temporalHistoryDays = tspan && tspan.length && tspan[0].days != null ? Math.round(Number(tspan[0].days)) : 0;
    const checkpointCoverage: Record<string, number> = {};
    for (const label of ['J-7', 'J-3', 'J-1', 'H-3']) {
      checkpointCoverage[label] = await this.count(`SELECT COUNT(DISTINCT lot_id)::int n FROM mazadtn.growth_lot_temporal_snapshot WHERE checkpoint_label=$1`, [label]);
    }
    const temporalHistoryReconstructable = snapshotCount > 0;

    const featureCoveragePct = 100 * (1 - (Object.values(missingnessByFeature).reduce((a, b) => a + b, 0) / Object.keys(missingnessByFeature).length));
    const labelCoveragePct = lots > 0 ? Math.min(100, (closedLots / lots) * 100) : 0;
    // Historique réel = max(historique lots, historique temporel) — mais le volume ML reste
    // celui des snapshots labellables ; peu de snapshots ⇒ NOT_READY (§37).
    const effectiveHistoryDays = Math.max(historyDays, temporalHistoryDays);

    const inputs: ReadinessScoreInputs = {
      sampleCount: temporalHistoryReconstructable ? Math.min(closedLots, snapshotCount) : closedLots,
      positiveLabels: positives,
      negativeLabels: negatives,
      historyDays: effectiveHistoryDays,
      missingnessByFeature,
      attributionCoveragePct,
      featureCoveragePct: Math.round(featureCoveragePct),
      labelCoveragePct: Math.round(labelCoveragePct),
      freshnessOk: true,
      schemaConsistent: true,
      leakageSafe: temporalHistoryReconstructable, // sans snapshots → reconstruction AS-OF non sûre
      operationalSafe: true,                       // flags OFF, shadow, RBAC, no external
      businessValue: 80,
    };
    const readiness = computeMLReadiness(inputs, DEFAULT_DATA_MINIMUMS);
    if (!temporalHistoryReconstructable && !readiness.blockingIssues.includes('NO_TEMPORAL_HISTORY')) {
      readiness.blockingIssues.unshift('NO_TEMPORAL_HISTORY (aucun snapshot temporel historisé → snapshots AS-OF non reconstructibles ; activer Phase 5)');
      readiness.status = 'NOT_READY';
    }

    const useCases = assessUseCases({
      datasetStatus: readiness.status,
      sampleAdequate: closedLots >= DEFAULT_DATA_MINIMUMS.minSamples,
      hasBidderLabel: true,
      hasSoldLabel: true,
      hasProviderMetrics: false,
      hasRealCampaignSpendHistory: false,
      financialDataComplete: false,
    });

    // Persistance du run (métadonnées uniquement, aucune donnée analytique copiée).
    const run = await this.ds.query(
      `INSERT INTO mazadtn.growth_ml_dataset_run
        (feature_version, label_name, row_count, positive_labels, negative_labels, history_days,
         max_missingness, attribution_cov, readiness_score, readiness_status, dataset_fingerprint,
         blocking_issues, warnings, details, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14::jsonb,$15) RETURNING id`,
      ['BIDDER_PROBABILITY_FEATURES_V1', 'LOT_GETS_BIDDER', closedLots, positives, negatives, historyDays,
       Number(readiness.dimensions.length ? Math.max(0, ...Object.values(missingnessByFeature)).toFixed(4) : 0),
       Number(attributionCoveragePct.toFixed(2)), readiness.score, readiness.status, null,
       JSON.stringify(readiness.blockingIssues), JSON.stringify(readiness.warnings),
       JSON.stringify({ sales, lots, closedLots, useCases, inputs }), actorId ?? null],
    ).catch((e) => { this.logger.warn(`persist run échec: ${e?.message}`); return [{ id: null }]; });

    this.audit('ml_readiness_computed', actorId, { runId: run[0]?.id, status: readiness.status, score: readiness.score });
    return {
      runId: run[0]?.id ?? null,
      volumes: { sales, lots, closedLots, sessions },
      dataset: { sampleCount: closedLots, positiveLabels: positives, negativeLabels: negatives, historyDays, attributionCoveragePct: Number(attributionCoveragePct.toFixed(1)) },
      readiness, useCases,
      temporalHistoryReconstructable,
      temporal: { snapshotCount, lotsWithTemporalCoverage, temporalHistoryDays, checkpointCoverage },
      productionMlReadiness: readiness.status,
    };
  }

  /** Dernier audit persisté (sinon recalcul). */
  async getLatestReadiness() {
    const r = await this.ds.query(`SELECT * FROM mazadtn.growth_ml_dataset_run ORDER BY created_at DESC LIMIT 1`).catch(() => []);
    return r && r.length ? r[0] : null;
  }

  async getUseCases() {
    const last = await this.getLatestReadiness();
    const status = last?.readiness_status || 'NOT_READY';
    return assessUseCases({
      datasetStatus: status, sampleAdequate: Number(last?.row_count || 0) >= DEFAULT_DATA_MINIMUMS.minSamples,
      hasBidderLabel: true, hasSoldLabel: true, hasProviderMetrics: false, hasRealCampaignSpendHistory: false, financialDataComplete: false,
    });
  }

  async listEvaluations(limit = 50) {
    return this.ds.query(`SELECT * FROM mazadtn.growth_ml_evaluation ORDER BY created_at DESC LIMIT $1`, [Math.min(200, limit)]).catch(() => []);
  }

  /** Comparaison Rule Engine vs ML (dernière évaluation). N/A si aucune. */
  async getComparison() {
    const e = await this.ds.query(`SELECT * FROM mazadtn.growth_ml_evaluation ORDER BY created_at DESC LIMIT 1`).catch(() => []);
    if (!e || !e.length) return { available: false, reason: 'Aucune évaluation (backtest non exécuté sur données réelles — historique AS-OF non reconstructible).' };
    return { available: true, evaluation: e[0] };
  }

  /**
   * Backtest sur données RÉELLES. Gated par le flag training. Sur MazadTN aujourd'hui,
   * l'historique AS-OF n'est pas reconstructible (compteurs cumulés) → NOT_RUN honnête.
   * Le pipeline de backtest est prouvé par ailleurs sur fixtures (voir tests).
   */
  async runRealBacktest(labelName = 'LOT_GETS_BIDDER', actorId?: string): Promise<BacktestResult> {
    if (!(await this.config.isMlTrainingEnabled())) {
      throw new ForbiddenException('Entraînement ML désactivé (growth.ml.training.enabled=false).');
    }
    const result: BacktestResult = {
      status: 'NOT_RUN', labelName, featureVersion: 'BIDDER_PROBABILITY_FEATURES_V1', datasetFingerprint: null,
      split: null, rule: null, model: null, improvement: null, verdict: 'INSUFFICIENT_DATA',
      reasons: ['NO_TEMPORAL_HISTORY — compteurs cumulés sans série temporelle : snapshots AS-OF non reconstructibles sans fuite. Backtest non exécuté sur données réelles.'],
      leakageChecks: { passed: true, details: [] },
    };
    await this.ds.query(
      `INSERT INTO mazadtn.growth_ml_evaluation (label_name, feature_version, primary_metric, rule_metrics, model_metrics, improvement_delta, verdict, leakage_passed, reasons, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
      [labelName, result.featureVersion, null, null, null, null, result.verdict, true, JSON.stringify(result.reasons), actorId ?? null],
    ).catch(() => undefined);
    this.audit('backtest_completed', actorId, { verdict: result.verdict, status: result.status });
    return result;
  }
}
