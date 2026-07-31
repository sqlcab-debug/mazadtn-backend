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

  /** Recherche texte (référence CRM). */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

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
