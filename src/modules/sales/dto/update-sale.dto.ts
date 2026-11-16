import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';

/** Types de commission huissier acceptés pour une vente créée par un huissier. */
const ALLOWED_BAILIFF_COMMISSION_TYPES = ['FIXED_TTC', 'PERCENT_TTC'];

/**
 * Coerce une valeur en nombre décimal (ou undefined si vide / invalide).
 * Tolère la virgule décimale (saisie FR) et les chaînes numériques.
 */
function toDecimal(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(String(value).replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}

/**
 * QW6 (sprint hardening 2026-05-22) : DTO strict pour PATCH /sales/:id.
 *
 * Tous les champs sont optionnels (PATCH partiel) mais whitelisted —
 * `forbidNonWhitelisted: true` (global ValidationPipe) refuse tout champ
 * non listé ici. Cela bloque le mass assignment :
 *   - `created_by`, `created_by_role`, `assigned_bailiff_id`,
 *     `bailiff_office_id`, `publication_hash`, `integrity_hash` → refusés.
 *
 * Le champ `status` est volontairement absent : seuls les endpoints
 * spécialisés (/upcoming, /activate, /publish, /return-to-seller, legal/*)
 * peuvent changer le statut, jamais un PATCH libre.
 */

const ALLOWED_SALE_TYPES = ['standard', 'flash'];

export class UpdateSaleDto {
  @IsOptional()
  @IsString()
  @MinLength(3, { message: 'Le titre doit faire au moins 3 caractères.' })
  @MaxLength(255)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  slug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  description?: string;

  // ── PHASE 8B-2 — variantes multilingues ADDITIVES (facultatives). Longueurs
  // alignées sur l'original vente (titre 200, description TEXT). Le FR
  // (`title`/`description`) reste canonique ; `''` est normalisé en NULL. ──
  @IsOptional()
  @IsString()
  @MaxLength(200)
  titleAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  titleEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  descriptionAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  descriptionEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  sellerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  sellerType?: string;

  @IsOptional()
  @IsIn(ALLOWED_SALE_TYPES, {
    message: `Type de vente invalide. Valeurs autorisées : ${ALLOWED_SALE_TYPES.join(', ')}.`,
  })
  saleType?: string;

  @IsOptional()
  @IsDateString({}, { message: 'startsAt doit être une date ISO 8601 valide.' })
  startsAt?: string;

  @IsOptional()
  @IsDateString({}, { message: 'endsAt doit être une date ISO 8601 valide.' })
  endsAt?: string;

  @IsOptional()
  @IsNumberString({}, { message: 'depositAmount doit être un nombre.' })
  depositAmount?: string;

  @IsOptional()
  @IsBoolean()
  depositRequired?: boolean;

  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;

  @IsOptional()
  @IsBoolean()
  commissionOverrideEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  locationGouvernorat?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  locationCity?: string;

  // F0.1 — Paramètres financiers modifiables AVANT publication (gaté OFF).
  // Mêmes bornes que CreateSaleDto ; tous optionnels ⇒ zéro régression.
  @IsOptional()
  @Transform(({ value }) => toDecimal(value))
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'La commission plateforme doit être un nombre.' })
  @Min(0, { message: 'La commission plateforme ne peut pas être négative.' })
  @Max(20, { message: 'La commission plateforme ne peut pas dépasser 20 %.' })
  platformCommissionPercent?: number;

  @IsOptional()
  @IsIn(ALLOWED_BAILIFF_COMMISSION_TYPES, {
    message: `Type de commission huissier invalide. Valeurs autorisées : ${ALLOWED_BAILIFF_COMMISSION_TYPES.join(', ')}.`,
  })
  bailiffCommissionType?: string;

  @IsOptional()
  @Transform(({ value }) => toDecimal(value))
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'La commission huissier (%) doit être un nombre.' })
  @Min(0, { message: 'La commission huissier ne peut pas être négative.' })
  @Max(30, { message: 'La commission huissier ne peut pas dépasser 30 %.' })
  bailiffCommissionPercent?: number;

  @IsOptional()
  @Transform(({ value }) => toDecimal(value))
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Le forfait huissier doit être un nombre.' })
  @Min(0, { message: 'Le forfait huissier ne peut pas être négatif.' })
  bailiffCommissionFixedTtc?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  bailiffCommissionJustification?: string;
}

/**
 * DTO pour POST /sales (création).
 * Champs critiques (`title`, `sellerId`) requis ; le reste optionnel.
 *
 * Note TS : on n'étend pas UpdateSaleDto (collision title/sellerName) —
 * on duplique les champs pour avoir un `title` strictement requis ici.
 */
export class CreateSaleDto {
  @IsString()
  @MinLength(3, { message: 'Le titre doit faire au moins 3 caractères.' })
  @MaxLength(255)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  slug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  description?: string;

  // ── PHASE 8B-2 — variantes multilingues ADDITIVES (facultatives). ──
  @IsOptional()
  @IsString()
  @MaxLength(200)
  titleAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  titleEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  descriptionAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  descriptionEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  sellerId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  sellerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  sellerType?: string;

  @IsOptional()
  @IsIn(ALLOWED_SALE_TYPES, {
    message: `Type de vente invalide. Valeurs autorisées : ${ALLOWED_SALE_TYPES.join(', ')}.`,
  })
  saleType?: string;

  @IsOptional()
  @IsDateString({}, { message: 'startsAt doit être une date ISO 8601 valide.' })
  startsAt?: string;

  @IsOptional()
  @IsDateString({}, { message: 'endsAt doit être une date ISO 8601 valide.' })
  endsAt?: string;

  @IsOptional()
  @IsNumberString({}, { message: 'depositAmount doit être un nombre.' })
  depositAmount?: string;

  @IsOptional()
  @IsBoolean()
  depositRequired?: boolean;

  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;

  @IsOptional()
  @IsBoolean()
  commissionOverrideEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  locationGouvernorat?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  locationCity?: string;

  // ───────────────────────────────────────────────────────────────────────
  // F0.1 — Paramètres financiers (Financial Settlement Engine TTC, gaté OFF).
  // Ce DTO sert ADMIN + SUPERVISEUR + HUISSIER (POST /sales). La distinction
  // se fait via le rôle de l'acteur dans SalesService.create :
  //   - admin / superviseur  → vente VOLONTAIRE : platform % + forfait huissier.
  //   - huissier             → vente BAILIFF_CREATED : platform % + commission
  //                            huissier (FIXED_TTC ou PERCENT_TTC ≤ 30 ;
  //                            si PERCENT_TTC > 20 ⇒ justification obligatoire).
  // Tous OPTIONNELS → aucun client existant n'en envoie ⇒ zéro régression.
  // ───────────────────────────────────────────────────────────────────────

  /**
   * Commission plateforme (% du prix adjugé, TTC). Défaut métier : 5 %.
   * Bornes : 0 ≤ x ≤ 20. Décimales autorisées.
   */
  @IsOptional()
  @Transform(({ value }) => toDecimal(value))
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'La commission plateforme doit être un nombre.' })
  @Min(0, { message: 'La commission plateforme ne peut pas être négative.' })
  @Max(20, { message: 'La commission plateforme ne peut pas dépasser 20 %.' })
  platformCommissionPercent?: number;

  /**
   * Type de commission huissier (vente créée par un huissier).
   * FIXED_TTC = forfait TTC ; PERCENT_TTC = pourcentage du prix adjugé.
   */
  @IsOptional()
  @IsIn(ALLOWED_BAILIFF_COMMISSION_TYPES, {
    message: `Type de commission huissier invalide. Valeurs autorisées : ${ALLOWED_BAILIFF_COMMISSION_TYPES.join(', ')}.`,
  })
  bailiffCommissionType?: string;

  /**
   * Commission huissier en pourcentage (PERCENT_TTC). Bornes : 0 ≤ x ≤ 30.
   * Si > 20 %, une justification (`bailiffCommissionJustification`) est obligatoire.
   */
  @IsOptional()
  @Transform(({ value }) => toDecimal(value))
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'La commission huissier (%) doit être un nombre.' })
  @Min(0, { message: 'La commission huissier ne peut pas être négative.' })
  @Max(30, { message: 'La commission huissier ne peut pas dépasser 30 %.' })
  bailiffCommissionPercent?: number;

  /**
   * Forfait huissier (montant TTC). Vente volontaire (forfait) ou huissier
   * (FIXED_TTC). ≥ 0. Décimales autorisées.
   */
  @IsOptional()
  @Transform(({ value }) => toDecimal(value))
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Le forfait huissier doit être un nombre.' })
  @Min(0, { message: 'Le forfait huissier ne peut pas être négatif.' })
  bailiffCommissionFixedTtc?: number;

  /**
   * Justification — obligatoire si commission huissier PERCENT_TTC > 20 %.
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  bailiffCommissionJustification?: string;
}
