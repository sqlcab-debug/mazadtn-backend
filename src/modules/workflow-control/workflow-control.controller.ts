/**
 * WorkflowControlController (scaffold Process Check — 2026-05-23)
 *
 * Endpoints admin pour le Workflow Control Center.
 *
 *   GET  /api/admin/workflow-control/health/:saleId  → health check d'une vente
 *   POST /api/admin/workflow-control/scan            → lance scan complet
 *
 * STATUS : SCAFFOLD — endpoints exposés, branchés sur les services (qui sont
 * eux-mêmes des stubs). Aucun risque tant que RULES_REGISTRY est vide :
 * le scan retournera "tout healthy" sur toutes les ventes.
 *
 * Sécurité :
 *  - JwtAuthGuard via global APP_GUARD (déjà en place)
 *  - RolesGuard explicite + @Roles(ADMIN, SUPER_ADMIN)
 *  - MFA Enforcement Guard sur /scan (action lourde : audit Phase 0 dira si on l'ajoute)
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SaleHealthCheckService } from './services/sale-health-check.service';
import { WorkflowScanService } from './services/workflow-scan.service';

@Controller('admin/workflow-control')
@UseGuards(JwtAuthGuard, RolesGuard)
export class WorkflowControlController {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly healthCheck: SaleHealthCheckService,
    private readonly scan: WorkflowScanService,
  ) {}

  /**
   * Health check ponctuel d'une vente.
   */
  @Get('health/:saleId')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  async getHealthForSale(@Param('saleId', new ParseUUIDPipe()) saleId: string) {
    // Charge le minimum pour identifier la vente
    const rows = await this.dataSource.query(
      `SELECT id, title, status, sale_type, starts_at, ends_at, deposit_amount,
              created_by, created_by_role, assigned_bailiff_id, created_at, updated_at
       FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
      [saleId],
    );
    if (!rows || rows.length === 0) {
      return { error: 'sale_not_found', saleId };
    }
    return this.healthCheck.checkSale(rows[0]);
  }

  /**
   * Scan complet (full sweep). Action lourde — restreinte ADMIN+.
   *
   * Body :
   *   - limit?         : nombre max de ventes (default 1000, plafond 5000)
   *   - statusFilter?  : array de status à scanner
   *   - includeDeleted?: inclure soft-deleted
   */
  @Post('scan')
  @HttpCode(200)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async runScan(
    @Body() body: { limit?: number; statusFilter?: string[]; includeDeleted?: boolean } = {},
  ) {
    return this.scan.scanAll(body);
  }
}
