import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  IsNumber,
  Min,
  Max,
  IsIn,
} from 'class-validator';
import { Transform } from 'class-transformer';

/**
 * Transforme une valeur en nombre décimal (ou undefined si vide / invalide).
 * Accepte les virgules décimales (saisie FR) et les chaînes numériques.
 */
function toDecimal(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(String(value).replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}

// Types de vendeur acceptés (avec et sans accents pour compatibilité frontend)
const VALID_SELLER_TYPES = [
  'Entreprise privée',
  'Entreprise privee',
  'Institution publique',
  "Société d'État",
  'Societe d\'Etat',
  'ONG',
  'Association',
];

export class CreateSaleDto {
  @IsString()
  @IsNotEmpty({ message: 'Le titre est obligatoire' })
  @Length(3, 200, { message: 'Le titre doit contenir entre 3 et 200 caractères' })
  @Transform(({ value }) => String(value || '').trim())
  title: string;

  @IsOptional()
  @IsString()
  @Length(0, 5000)
  @Transform(({ value }) => String(value || '').trim())
  description?: string;

  @IsOptional()
  @IsString()
  @Length(0, 300)
  @Transform(({ value }) => String(value || '').trim())
  location?: string;

  @IsOptional()
  @IsString()
  @Length(0, 255)
  @Transform(({ value }) => String(value || '').trim())
  location_city?: string;

  @IsOptional()
  @IsString()
  @Length(0, 255)
  @Transform(({ value }) => String(value || '').trim())
  location_governorate?: string;

  @IsOptional()
  @IsString()
  @Length(0, 500)
  @Transform(({ value }) => String(value || '').trim())
  seller_notes?: string;

  @IsOptional()
  @IsString()
  @Length(0, 255)
  @Transform(({ value }) => String(value || '').trim())
  seller_name?: string;

  @IsOptional()
  @IsString()
  @IsIn(VALID_SELLER_TYPES, { message: 'Type de vendeur invalide' })
  seller_type?: string;

  /**
   * seller_user_id : ignoré en production — le contrôleur utilise req.user.sub.
   * Déclaré ici pour éviter le rejet par forbidNonWhitelisted.
   */
  @IsOptional()
  @IsString()
  seller_user_id?: string;

  @IsOptional()
  @IsNumber({}, { message: 'Le montant de caution doit être un nombre' })
  @Min(0, { message: 'Le montant de caution ne peut pas être négatif' })
  caution_amount?: number;

  @IsOptional()
  @IsString()
  @IsIn(['TND', 'EUR', 'USD'], { message: 'Devise invalide' })
  currency?: string;

  @IsOptional()
  @IsBoolean({ message: 'caution_enabled doit être un booléen' })
  @Transform(({ value }) => {
    if (value === true || value === 'true' || value === 1 || value === '1') return true;
    if (value === false || value === 'false' || value === 0 || value === '0') return false;
    return undefined;
  })
  caution_enabled?: boolean;

  @IsOptional()
  @IsString()
  @Length(0, 50)
  start_at?: string;

  @IsOptional()
  @IsString()
  @Length(0, 50)
  end_at?: string;

  @IsOptional()
  @IsString()
  @IsIn(['standard', 'flash'], { message: 'Type de vente invalide' })
  sale_type?: string;

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => {
    if (value === true || value === 'true' || value === 1 || value === '1') return true;
    if (value === false || value === 'false' || value === 0 || value === '0') return false;
    return undefined;
  })
  is_featured?: boolean;

  // ─────────────────────────────────────────────────────────────────────────
  // F0.1 — Paramètres financiers (Financial Settlement Engine TTC, gaté OFF).
  // Vente VENDEUR = vente VOLONTAIRE : commission plateforme + forfait huissier
  // éventuel (FIXED_TTC). Jamais de pourcentage huissier côté vendeur
  // (déontologie : pas de partage d'honoraires huissier).
  // Tous OPTIONNELS → aucun client existant n'en envoie ⇒ zéro régression.
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Commission plateforme (% du prix adjugé, TTC). Défaut métier : 5 %.
   * Bornes : 0 ≤ x ≤ 20. Décimales autorisées.
   */
  @IsOptional()
  @Transform(({ value }) => toDecimal(value))
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'La commission plateforme doit être un nombre.' })
  @Min(0, { message: 'La commission plateforme ne peut pas être négative.' })
  @Max(20, { message: 'La commission plateforme ne peut pas dépasser 20 %.' })
  platform_commission_percent?: number;

  /**
   * Forfait huissier (montant TTC du forfait huissier pour ce dossier).
   * Vente volontaire : facultatif, ≥ 0. Décimales autorisées.
   */
  @IsOptional()
  @Transform(({ value }) => toDecimal(value))
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Le forfait huissier doit être un nombre.' })
  @Min(0, { message: 'Le forfait huissier ne peut pas être négatif.' })
  bailiff_commission_fixed_ttc?: number;
}
