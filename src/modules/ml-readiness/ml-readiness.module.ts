import { Module } from '@nestjs/common';
import { MLReadinessService } from './ml-readiness.service';
import { MLReadinessController } from './ml-readiness.controller';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';
import { SecurityModule } from '../security/security.module';

/**
 * MLReadinessModule — Phase 4 (Optimization / ML Readiness).
 * Réutilise GrowthConfig (flags), event bus, RBAC (SecurityModule) et le Rule Engine
 * (decision-engine, importé en pur, sans dépendance de module) comme BASELINE.
 * Additif, OFF par défaut, MESURE/SHADOW uniquement, aucune action/dépense/appel externe.
 */
@Module({
  imports: [GrowthFoundationsModule, SecurityModule],
  controllers: [MLReadinessController],
  providers: [MLReadinessService],
  exports: [MLReadinessService],
})
export class MLReadinessModule {}
