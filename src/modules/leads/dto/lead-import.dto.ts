import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';

/** Un lead brut (ex. ligne exportée de Facebook Lead Ads). */
export class LeadItemDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fullName?: string;

  @IsString()
  @MaxLength(255)
  email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  phone?: string;
}

export class LeadImportDto {
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => LeadItemDto)
  leads!: LeadItemDto[];

  /** true = simulation (aucune écriture, aucun e-mail). Défaut true (sécurité). */
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  /** true = envoie l'e-mail « activez votre compte » aux comptes créés. */
  @IsOptional()
  @IsBoolean()
  sendInvites?: boolean;

  /** Étiquette de provenance stockée sur le compte (défaut 'facebook_lead'). */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  source?: string;
}
