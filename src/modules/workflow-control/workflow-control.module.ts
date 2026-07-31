/**
 * WorkflowControlModule (scaffold Process Check — 2026-05-23)
 *
 * Module NestJS pour le Workflow Control Center.
 *
 * STATUS : SCAFFOLD — module COMPLET mais **NON IMPORTÉ** dans app.module.ts
 * tant que l'audit Phase 0 n'est pas validé. Cela évite que le scaffold ne soit
 * exposé en prod par accident. Pour l'activer après validation, ajouter
 * `WorkflowControlModule` aux imports de AppModule.
 */
import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
import { WorkflowControlController } from './workflow-control.controller';
import { SaleHealthCheckService } from './services/sale-health-check.service';
import { WorkflowValidationEngineService } from './services/workflow-validation-engine.service';
import { WorkflowScanService } from './services/workflow-scan.service';

@Module({
  imports: [
    SecurityModule, // pour réutiliser RolesGuard / JwtAuthGuard / MfaEnforcementGuard
  ],
  controllers: [WorkflowControlController],
  providers: [
    WorkflowValidationEngineService,
    SaleHealthCheckService,
    WorkflowScanService,
  ],
  exports: [
    SaleHealthCheckService,
    WorkflowValidationEngineService,
    WorkflowScanService,
  ],
})
export class WorkflowControlModule {}
