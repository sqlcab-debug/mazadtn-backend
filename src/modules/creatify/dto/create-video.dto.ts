import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

export const ALLOWED_ASPECT_RATIOS = ['9x16', '16x9', '1x1'] as const;
export type AllowedAspectRatio = (typeof ALLOWED_ASPECT_RATIOS)[number];

/**
 * Création d'un job vidéo IA.
 * ⚠️ VERROU ARABIC_ONLY : aucun champ `language` / `locale` / `voice` n'est accepté.
 * Le ValidationPipe global (whitelist + forbidNonWhitelisted) REJETTE toute propriété
 * non listée ici — donc `language=fr`/`language=en` envoyé par un client → 400.
 * La langue (ar), la voix arabe et la locale provider sont décidées EXCLUSIVEMENT côté backend.
 */
export class CreateCreatifyVideoDto {
  // Accepte un UUID OU un identifiant lisible (slug / référence / numéro de lot).
  // La résolution en UUID réel se fait côté service (fetchLot/fetchSale).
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

  /**
   * Script arabe RELU/ÉDITÉ par l'administrateur depuis l'aperçu (§8 « Modifier le script »).
   * Optionnel : s'il est absent, le backend construit le script arabe depuis les données du lot.
   * Qu'il soit fourni ou non, il est TOUJOURS re-validé ARABIC_ONLY côté backend.
   */
  @IsOptional()
  @IsString()
  @Length(1, 5000)
  script?: string;

  /** Clé d'idempotence anti double-clic (générée côté frontend, ex. UUID). */
  @IsOptional()
  @IsString()
  @Length(8, 120)
  idempotencyKey?: string;
}
