import {
  IsBoolean,
  IsOptional,
  IsString,
  Length,
  IsNumber,
  Min,
  IsIn,
} from 'class-validator';
import { Transform } from 'class-transformer';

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

export class UpdateSaleDto {
  @IsOptional()
  @IsString()
  @Length(3, 200, { message: 'Le titre doit contenir entre 3 et 200 caractères' })
  @Transform(({ value }) => String(value || '').trim())
  title?: string;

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
  @IsNumber()
  @Min(0)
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
}
