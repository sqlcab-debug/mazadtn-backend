import { Type } from 'class-transformer';
import {
  IsBooleanString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CrmCustomerStatus, CrmProfileType, CrmRiskLevel } from '../enums/crm.enums';

/** Filtres + pagination de la liste clients CRM. */
export class ListClientsQueryDto {
  @IsOptional()
  @IsEnum(CrmCustomerStatus, { message: 'Statut invalide.' })
  status?: CrmCustomerStatus;

  /** Filtre par type (vue Vendeurs / Acheteurs). BUYER/SELLER → inclut BOTH. */
  @IsOptional()
  @IsEnum(CrmProfileType, { message: 'Type invalide.' })
  type?: CrmProfileType;

  @IsOptional()
  @IsEnum(CrmRiskLevel, { message: 'Niveau de risque invalide.' })
  risk?: CrmRiskLevel;

  /** 'true' → uniquement les clients VIP. */
  @IsOptional()
  @IsBooleanString({ message: 'vip doit être true/false.' })
  vip?: string;

  /** 'true' → uniquement les clients blacklistés. */
  @IsOptional()
  @IsBooleanString({ message: 'blacklist doit être true/false.' })
  blacklist?: string;

  /** 'true' → clients ACTIFS (customer_status ACTIVE ou VIP, non blacklistés) — aligné sur les compteurs du dashboard. */
  @IsOptional()
  @IsBooleanString({ message: 'active doit être true/false.' })
  active?: string;

  /** Recherche texte (référence CRM). */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  /** Recherche multi-champs (Nom / Email / Téléphone) combinés via `match`. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  /** Combinateur des champs name/email/phone : 'ET' (tous) ou 'OU' (au moins un). Défaut OU. */
  @IsOptional()
  @IsString()
  @MaxLength(2)
  match?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page doit être un entier.' })
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit doit être un entier.' })
  @Min(1)
  @Max(100)
  limit?: number = 25;
}
