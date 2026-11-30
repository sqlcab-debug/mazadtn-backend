import { Module } from '@nestjs/common';
import { AdminBadgesController } from './admin-badges.controller';
import { AdminBadgesService } from './admin-badges.service';

/**
 * Pastilles de nouveautés — sidebar Admin. 100 % ADDITIF, lecture de signaux métier
 * existants + état de lecture par admin (tables admin_badge_*). INERTE si
 * ADMIN_BADGES_ENABLED=false. N'importe aucun module métier : les comptages se font en
 * SQL brut (DataSource) sur des tables qualifiées — aucun couplage ni impact workflow.
 */
@Module({
  controllers: [AdminBadgesController],
  providers: [AdminBadgesService],
  exports: [AdminBadgesService],
})
export class AdminBadgesModule {}
