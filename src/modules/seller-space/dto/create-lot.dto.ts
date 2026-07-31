import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  IsNumber,
  Min,
  IsIn,
  IsUUID,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

const VALID_CONDITIONS = ['new', 'excellent', 'good', 'fair', 'poor', 'unknown', 'neuf'];

export class CreateLotDto {
  @IsUUID(undefined, { message: 'sale_id doit être un UUID valide' })
  sale_id: string;

  @IsString()
  @IsNotEmpty({ message: 'Le titre est obligatoire' })
  @Length(3, 300, { message: 'Le titre doit contenir entre 3 et 300 caractères' })
  @Transform(({ value }) => String(value || '').trim())
  title: string;

  @IsOptional()
  @IsString()
  @Length(0, 10000)
  @Transform(({ value }) => String(value || '').trim())
  description?: string;

  @IsOptional()
  @IsNumber({}, { message: 'Le prix de départ doit être un nombre' })
  @Min(1, { message: 'Le prix de départ minimum est 1' })
  @Type(() => Number)
  starting_price?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  reserve_price?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Type(() => Number)
  bid_increment_amount?: number;

  @IsOptional()
  @IsString()
  @IsIn(VALID_CONDITIONS, { message: `Condition invalide. Valeurs acceptées: ${VALID_CONDITIONS.join(', ')}` })
  @Transform(({ value }) => String(value || 'unknown').toLowerCase().trim())
  item_condition?: string;

  @IsOptional()
  @IsString()
  @IsIn(VALID_CONDITIONS, { message: `Condition invalide` })
  @Transform(({ value }) => String(value || '').toLowerCase().trim())
  condition?: string;

  @IsOptional()
  @IsString()
  @Length(0, 100)
  @Transform(({ value }) => String(value || '').trim())
  category?: string;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  @Transform(({ value }) => String(value || '').trim())
  location_city?: string;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  @Transform(({ value }) => String(value || '').trim())
  location_governorate?: string;

  @IsOptional()
  @IsString()
  @Length(0, 300)
  @Transform(({ value }) => String(value || '').trim())
  location?: string;

  @IsOptional()
  @IsString()
  @Length(0, 600)
  @Transform(({ value }) => String(value || '').trim())
  main_image_url?: string;

  @IsOptional()
  @IsString()
  @Length(0, 600)
  @Transform(({ value }) => String(value || '').trim())
  image_url?: string;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  @Transform(({ value }) => String(value || '').trim())
  seller_name?: string;

  @IsOptional()
  @IsString()
  @Length(0, 50)
  @Transform(({ value }) => String(value || '').trim())
  reference?: string;
}
