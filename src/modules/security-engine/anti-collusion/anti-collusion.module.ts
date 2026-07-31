import { Module } from '@nestjs/common';
import { AntiCollusionService } from './anti-collusion.service';

/**
 * SPRINT 8 — Module Anti-Collusion V1 (MONITOR ONLY).
 * Fournit AntiCollusionService (DataSource seul). Le @Cron est gated (flag OFF par
 * défaut → inerte). Importé par SecurityModule pour exposer scan/summary via le
 * SecurityController existant (RBAC + audit déjà en place).
 */
@Module({
  providers: [AntiCollusionService],
  exports: [AntiCollusionService],
})
export class AntiCollusionModule {}
