/**
 * WorkflowScanService (scaffold Process Check — 2026-05-23)
 *
 * Orchestre le scan complet de la plateforme : récupère toutes les ventes,
 * exécute le health-check sur chacune via SaleHealthCheckService, agrège
 * en un WorkflowScanReport.
 *
 * STATUS : SCAFFOLD — orchestrateur défini, sans impact prod tant que
 * RULES_REGISTRY est vide. Une fois les règles branchées, le scan peut
 * être déclenché manuellement via /admin/workflow-control/scan.
 *
 * Perf : conçu pour batch — limite ECS task memory. Pour > 5000 ventes,
 * faire pagination + persistance en DB des scan reports.
 */
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import {
  SaleHealthCheckResult,
  WorkflowScanReport,
} from '../dto/health-check-result.dto';
import { SaleHealthCheckService } from './sale-health-check.service';

@Injectable()
export class WorkflowScanService {
  private readonly logger = new Logger(WorkflowScanService.name);

  /** Plafond de sécurité pour éviter OOM (à ajuster après tests prod) */
  private readonly MAX_SCAN_SIZE = 5000;

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly healthCheck: SaleHealthCheckService,
  ) {}

  /**
   * Scan complet de toutes les ventes non-deleted.
   *
   * @param options
   *  - limit : plafond max de ventes scannées (default 1000)
   *  - statusFilter : ne scanner que certains statuts (ex. ['active','legal_review'])
   *  - includeDeleted : inclure soft-deleted (default false)
   */
  async scanAll(options: {
    limit?: number;
    statusFilter?: string[];
    includeDeleted?: boolean;
  } = {}): Promise<WorkflowScanReport> {
    const startedAt = new Date();
    const scanId = randomUUID();
    const limit = Math.min(options.limit || 1000, this.MAX_SCAN_SIZE);

    this.logger.log(
      `[scan] start id=${scanId} limit=${limit} statusFilter=${options.statusFilter?.join(',') || 'all'}`,
    );

    // SCAFFOLD : on charge juste les colonnes minimales pour l'instant.
    // Après Phase 0 validé, ajouter les JOIN nécessaires pour pré-charger le
    // contexte en un seul query (anti N+1).
    const where: string[] = [];
    const params: any[] = [];
    if (!options.includeDeleted) {
      where.push(`deleted_at IS NULL`);
    }
    if (options.statusFilter && options.statusFilter.length > 0) {
      where.push(`status = ANY($${params.length + 1})`);
      params.push(options.statusFilter);
    }
    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const sales = await this.dataSource.query(
      `SELECT id, title, status, sale_type, starts_at, ends_at, deposit_amount,
              created_by, created_by_role, assigned_bailiff_id, created_at, updated_at
       FROM mazadtn.sales
       ${whereClause}
       ORDER BY created_at DESC
       LIMIT ${limit}`,
      params,
    );

    const results: SaleHealthCheckResult[] = [];
    const violationCodeCounts: Record<string, number> = {};
    const byLevel: { healthy: number; warning: number; critical: number } = {
      healthy: 0,
      warning: 0,
      critical: 0,
    };

    for (const sale of sales) {
      try {
        const result = await this.healthCheck.checkSale(sale);
        results.push(result);
        byLevel[result.level]++;
        for (const v of result.violations) {
          violationCodeCounts[v.code] = (violationCodeCounts[v.code] || 0) + 1;
        }
      } catch (err: any) {
        this.logger.error(`[scan] health-check failed for sale=${sale.id}: ${err?.message}`);
      }
    }

    const topViolationCodes = Object.entries(violationCodeCounts)
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const finishedAt = new Date();
    const report: WorkflowScanReport = {
      scanId,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      totalSalesScanned: sales.length,
      byLevel,
      topViolationCodes,
      results,
    };
    this.logger.log(
      `[scan] done id=${scanId} scanned=${sales.length} ` +
        `healthy=${byLevel.healthy} warning=${byLevel.warning} critical=${byLevel.critical} ` +
        `dur=${report.durationMs}ms`,
    );
    return report;
  }
}
