import {
  IsOptional,
  IsString,
  Length,
  IsNumber,
  Min,
  IsIn,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

const VALID_CONDITIONS = ['new', 'excellent', 'good', 'fair', 'poor', 'unknown', 'neuf'];
const VALID_STATUSES = ['preparation', 'pending', 'active', 'closed', 'sold', 'unsold', 'disabled', 'upcoming'];

export class UpdateLotDto {
  @IsOptional()
  @IsString()
  @Length(3, 300)
  @Transform(({ value }) => String(value || '').trim())
  title?: string;

  @IsOptional()
  @IsString()
  @Length(0, 10000)
  @Transform(({ value }) => String(value || '').trim())
  description?: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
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
  @IsIn(VALID_CONDITIONS)
  @Transform(({ value }) => String(value || '').toLowerCase().trim())
  item_condition?: string;

  @IsOptional()
  @IsString()
  @IsIn(VALID_CONDITIONS)
  @Transform(({ value }) => String(value || '').toLowerCase().trim())
  condition?: string;

  @IsOptional()
  @IsString()
  @IsIn(VALID_STATUSES, { message: `Statut invalide. Valeurs: ${VALID_STATUSES.join(', ')}` })
  status?: string;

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
  @Length(0, 30)
  sale_start_at?: string;

  @IsOptional()
  @IsString()
  @Length(0, 30)
  sale_end_at?: string;
}
