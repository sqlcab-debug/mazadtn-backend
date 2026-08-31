import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsArray, IsOptional, IsString, MaxLength } from 'class-validator';
import { FavoritesService } from './favorites.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

class FavoriteBodyDto {
  @IsOptional() @IsString() @MaxLength(40) source?: string;
}
class MergeBodyDto {
  @IsOptional() @IsArray() lotIds?: string[];
}

/**
 * Favoris serveur — Phase 0.5. Bearer requis (source de vérité pour utilisateur
 * authentifié). Inerte tant que `growth.favorites.enabled` = OFF.
 */
@Controller('favorites')
@UseGuards(JwtAuthGuard)
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  /** Liste des lot_id favoris de l'utilisateur courant. */
  @Get()
  async list(@Req() req: any) {
    return this.favorites.list(req.user?.sub);
  }

  /** Fusion idempotente des favoris locaux (à la connexion).
   * Déclaré AVANT `:lotId` pour éviter que `merge` soit capté comme un lotId. */
  @Post('merge')
  async merge(@Req() req: any, @Body() body: MergeBodyDto) {
    return this.favorites.merge(req.user?.sub, body?.lotIds || []);
  }

  /** Ajoute un lot aux favoris. */
  @Post(':lotId')
  async add(
    @Req() req: any,
    @Param('lotId') lotId: string,
    @Body() body: FavoriteBodyDto,
  ) {
    return this.favorites.add(req.user?.sub, lotId, body?.source);
  }

  /** Retire un lot des favoris (soft delete). */
  @Delete(':lotId')
  async remove(@Req() req: any, @Param('lotId') lotId: string) {
    return this.favorites.remove(req.user?.sub, lotId);
  }
}
