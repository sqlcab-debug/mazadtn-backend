import { Module } from '@nestjs/common';
import { FavoritesService } from './favorites.service';
import { FavoritesController } from './favorites.controller';
import { GrowthFoundationsModule } from '../growth-foundations/growth-foundations.module';

/**
 * FavoritesModule — Phase 0.5. Favoris serveur (domaine métier lots).
 * Réutilise GrowthConfigService (flag `growth.favorites.enabled`) + event bus.
 * Additif, gated OFF par défaut, aucun appel externe.
 */
@Module({
  imports: [GrowthFoundationsModule],
  controllers: [FavoritesController],
  providers: [FavoritesService],
  exports: [FavoritesService],
})
export class FavoritesModule {}
