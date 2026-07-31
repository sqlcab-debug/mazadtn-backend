import { Module } from '@nestjs/common';
import { WorkflowAuditController } from './workflow-audit.controller';
import { WorkflowAuditService } from './workflow-audit.service';
import { WorkflowCaseController } from './workflow-case.controller';
import { WorkflowCaseService } from './workflow-case.service';

/**
 * Sprint V2 — Workflow Audit Module. ADDITIF, READ-ONLY métier, gaté WORKFLOW_AUDIT_ENABLED (OFF).
 * Sprint V4-A — Case management (traitement humain), gaté WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED (OFF).
 * N'importe aucun service de mutation métier. Utilise le DataSource global (SELECT + écriture
 * exclusive dans workflow_audit_*). Aucun cron, aucun guard global.
 */
@Module({
  controllers: [WorkflowAuditController, WorkflowCaseController],
  providers: [WorkflowAuditService, WorkflowCaseService],
  exports: [WorkflowAuditService, WorkflowCaseService],
})
export class WorkflowAuditModule {}
