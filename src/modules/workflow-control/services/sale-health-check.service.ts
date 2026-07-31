/**
 * SaleHealthCheckService (scaffold Process Check — 2026-05-23)
 *
 * Calcule le score de santé d'une vente à partir des violations détectées
 * par le WorkflowValidationEngine. Score 0-100, niveau dérivé healthy /
 * warning / critical.
 *
 * STATUS : SCAFFOLD — formule de scoring définie, charge data à implémenter
 * après Phase 0 audit validé (loadContext est un stub).
 */
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  HealthLevel,
  SaleHealthCheckResult,
} from '../dto/health-check-result.dto';
import { WorkflowViolation } from '../dto/workflow-violation.dto';
import { ValidationContext } from '../rules';
import { WorkflowValidationEngineService } from './workflow-validation-engine.service';

/** Compteurs par sévérité. */
interface SeveritySummary {
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
}

@Injectable()
export class SaleHealthCheckService {
  private readonly logger = new Logger(SaleHealthCheckService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly engine: WorkflowValidationEngineService,
  ) {}

  /**
   * Charge le contexte de validation d'une vente en parallèle via 5 queries
   * Promise.all() (anti N+1). Total : 5 round-trips DB par vente.
   *
   * Pour un scan batch optimal (>100 ventes), préférer `loadContextBatch`
   * qui factorise via une seule grosse query JOIN.
   */
  async loadContext(saleId: string): Promise<ValidationContext> {
    const [lots, saleVersions, legalReviewRows, legalSignatures, countsRow] = await Promise.all([
      this.dataSource.query(
        `SELECT id, title, status, starts_at, ends_at, starting_price,
                seller_id, category_id, sale_id, deleted_at, created_at, updated_at
         FROM mazadtn.lots WHERE sale_id = $1`,
        [saleId],
      ).catch(() => []),
      this.dataSource.query(
        `SELECT version_no, payload_hash, previous_hash, current_hash,
                event_type, actor_id, created_at_utc
         FROM mazadtn.sale_versions
         WHERE entity_id = $1
         ORDER BY version_no ASC`,
        [saleId],
      ).catch(() => []),
      this.dataSource.query(
        `SELECT id, sale_id, bailiff_id, status, assigned_by, assigned_at,
                resubmitted_at, published_at, notes
         FROM mazadtn.legal_reviews
         WHERE sale_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [saleId],
      ).catch(() => []),
      this.dataSource.query(
        `SELECT id, resource_type, resource_id, signed_by_user_id, signed_by_role,
                public_key_fingerprint, signed_at
         FROM mazadtn.legal_signatures
         WHERE sale_id = $1
         ORDER BY signed_at ASC`,
        [saleId],
      ).catch(() => []),
      // bid + payment counts via lots de la vente
      // FIX 2026-05-23 : cast p.lot_id::uuid (payments.lot_id est varchar, lots.id est uuid)
      this.dataSource.query(
        `SELECT
           (SELECT COUNT(*)::int FROM mazadtn.bids b
             JOIN mazadtn.lots l ON l.id = b.lot_id
             WHERE l.sale_id = $1) AS bid_count,
           (SELECT COUNT(*)::int FROM mazadtn.payments p
             JOIN mazadtn.lots l ON l.id = p.lot_id::uuid
             WHERE l.sale_id = $1 AND p.status NOT IN ('cancelled')) AS payment_count`,
        [saleId],
      ).catch(() => [{ bid_count: 0, payment_count: 0 }]),
    ]);

    return {
      lots: Array.isArray(lots) ? lots : [],
      saleVersions: Array.isArray(saleVersions) ? saleVersions : [],
      legalReview: legalReviewRows?.[0] || null,
      legalSignatures: Array.isArray(legalSignatures) ? legalSignatures : [],
      bidCount: Number(countsRow?.[0]?.bid_count ?? 0),
      paymentCount: Number(countsRow?.[0]?.payment_count ?? 0),
      now: Date.now(),
    };
  }

  /**
   * Lance un health check complet sur une vente.
   */
  async checkSale(sale: any): Promise<SaleHealthCheckResult> {
    const t0 = Date.now();
    const ctx = await this.loadContext(sale.id);
    const violations = this.engine.validate(sale, ctx);
    const summary = this.summarize(violations);
    const score = this.computeScore(summary);
    const level = this.deriveLevel(summary, score);
    return {
      saleId: sale.id,
      saleReference: sale.reference || null,
      saleTitle: sale.title || null,
      saleStatus: sale.status || 'unknown',
      saleCreatedAt: sale.created_at || sale.createdAt || null,
      score,
      level,
      violations,
      summary,
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
    };
  }

  /**
   * Agrège les violations par sévérité.
   */
  private summarize(violations: WorkflowViolation[]): SeveritySummary {
    const out: SeveritySummary = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    for (const v of violations) {
      out[v.severity] = (out[v.severity] || 0) + 1;
    }
    return out;
  }

  /**
   * Score 0-100. Pénalités cumulatives par sévérité.
   *   critical : -25
   *   high     : -15
   *   medium   : -7
   *   low      : -3
   *   info     :  0
   * Score plancher = 0.
   */
  private computeScore(summary: SeveritySummary): number {
    let score = 100;
    score -= summary.critical * 25;
    score -= summary.high * 15;
    score -= summary.medium * 7;
    score -= summary.low * 3;
    return Math.max(0, Math.min(100, score));
  }

  /**
   * Détermine le niveau :
   *  - 1+ critical    → critical
   *  - 0 critical mais 2+ high → critical
   *  - 0 critical et 1 high   → warning
   *  - 0 critical/high mais 3+ medium → warning
   *  - sinon → healthy
   */
  private deriveLevel(summary: SeveritySummary, score: number): HealthLevel {
    if (summary.critical > 0) return 'critical';
    if (summary.high >= 2) return 'critical';
    if (summary.high === 1) return 'warning';
    if (summary.medium >= 3) return 'warning';
    if (score < 70) return 'warning';
    return 'healthy';
  }
}
