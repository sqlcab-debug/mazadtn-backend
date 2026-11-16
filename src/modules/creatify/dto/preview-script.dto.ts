import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { ALLOWED_ASPECT_RATIOS } from './create-video.dto';
import type { AllowedAspectRatio } from './create-video.dto';

/**
 * Aperçu du script marketing arabe AVANT toute consommation de crédits (§8).
 * Ne déclenche AUCUN appel payant Creatify : le script est construit localement.
 * lotId/saleId : UUID OU identifiant lisible (slug/référence/numéro) — résolu côté service.
 */
export class PreviewScriptDto {
  @IsOptional()
  @IsString()
  @Length(1, 200)
  lotId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 200)
  saleId?: string;

  @IsOptional()
  @IsIn(ALLOWED_ASPECT_RATIOS)
  aspectRatio?: AllowedAspectRatio;

  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(180)
  videoLength?: number;
}
