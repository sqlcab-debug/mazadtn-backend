import {
  Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { WorkflowAuditService } from './workflow-audit.service';
import { RunAuditDto } from './dto/run-audit.dto';

/**
 * API du moteur d'audit Workflow (Sprint V2). ADMIN / SUPER_ADMIN uniquement.
 * Gaté par WORKFLOW_AUDIT_ENABLED (OFF par défaut → 403 partout = rollback logique).
 * READ-ONLY métier : `POST /run` n'écrit QUE des données d'audit (runs/findings/actions).
 * Aucune interface (V3). Aucune mutation métier, aucun auto-fix, aucune notification.
 */
@Controller('admin/workflow-audit')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class WorkflowAuditController {
  constructor(private readonly svc: WorkflowAuditService) {}

  private assertEnabled(): void {
    if (!this.svc.isEnabled()) {
      throw new ForbiddenException(
        "Moteur d'audit workflow désactivé (WORKFLOW_AUDIT_ENABLED=false).",
      );
    }
  }

  @Post('run')
  async run(@Body() dto: RunAuditDto, @Req() req: any) {
    this.assertEnabled();
    return this.svc.run(dto, req.user);
  }

  @Get('rules')
  async rules() {
    this.assertEnabled();
    return this.svc.listRules();
  }

  @Get('overview')
  async overview() {
    this.assertEnabled();
    return this.svc.overview();
  }

  @Get('runs')
  async runs(@Query('limit') limit?: string, @Query('offset') offset?: string) {
    this.assertEnabled();
    return this.svc.listRuns({ limit: Number(limit) || undefined, offset: Number(offset) || undefined });
  }

  @Get('runs/:id')
  async getRun(@Param('id', new ParseUUIDPipe()) id: string) {
    this.assertEnabled();
    return this.svc.getRun(id);
  }

  @Get('findings')
  async findings(@Query() query: any) {
    this.assertEnabled();
    return this.svc.listFindings({
      runId: query.runId, severity: query.severity, space: query.space, ruleCode: query.ruleCode,
      owner: query.owner, status: query.status, saleId: query.saleId,
      limit: Number(query.limit) || undefined, offset: Number(query.offset) || undefined,
    });
  }

  @Get('findings/:id')
  async getFinding(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any) {
    this.assertEnabled();
    return this.svc.getFinding(id, req.user);
  }
}
