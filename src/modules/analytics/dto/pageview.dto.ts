import { Type } from 'class-transformer';
import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/**
 * Phase 0.5 — DTO ADDITIF pour /analytics/pageview.
 * L'ancien contrat `{ page, visitorId }` reste 100 % valide : tous les nouveaux
 * champs sont OPTIONNELS. Longueurs bornées ; jamais interprété comme HTML.
 */
export class PageviewUtmDto {
  @IsOptional() @IsString() @MaxLength(200) source?: string;
  @IsOptional() @IsString() @MaxLength(200) medium?: string;
  @IsOptional() @IsString() @MaxLength(200) campaign?: string;
  @IsOptional() @IsString() @MaxLength(200) content?: string;
  @IsOptional() @IsString() @MaxLength(200) term?: string;
}

export class PageviewDto {
  @IsOptional() @IsString() @MaxLength(512) page?: string;
  @IsOptional() @IsString() @MaxLength(64) visitorId?: string;
  @IsOptional() @IsString() @MaxLength(64) sessionId?: string;
  @IsOptional() @IsString() @MaxLength(2048) landingUrl?: string;
  @IsOptional() @IsString() @MaxLength(2048) referrer?: string;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => PageviewUtmDto)
  utm?: PageviewUtmDto;
  @IsOptional() @IsString() @MaxLength(255) gclid?: string;
  @IsOptional() @IsString() @MaxLength(255) fbclid?: string;
}

/** Corps de POST /analytics/identity — liaison visiteur↔user (Bearer requis). */
export class IdentityLinkDto {
  @IsOptional() @IsString() @MaxLength(64) visitorId?: string;
  @IsOptional() @IsIn(['REGISTER', 'LOGIN', 'VERIFY']) linkSource?:
    | 'REGISTER'
    | 'LOGIN'
    | 'VERIFY';
}
