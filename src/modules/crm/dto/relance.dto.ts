import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CrmRelancePriority, CrmRelanceStatus } from '../enums/crm.enums';

export class CreateRelanceDto {
  @IsUUID('4', { message: 'profileId doit être un UUID valide.' })
  profileId!: string;

  @IsString({ message: 'L\'objet doit être une chaîne.' })
  @MinLength(2, { message: 'L\'objet doit contenir au moins 2 caractères.' })
  @MaxLength(200, { message: 'L\'objet ne peut pas dépasser 200 caractères.' })
  subject!: string;

  @IsOptional()
  @IsDateString({}, { message: 'dueAt doit être une date ISO.' })
  dueAt?: string;

  @IsOptional()
  @IsEnum(CrmRelancePriority, { message: 'Priorité invalide.' })
  priority?: CrmRelancePriority;
}

export class UpdateRelanceDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  subject?: string;

  @IsOptional()
  @IsDateString({}, { message: 'dueAt doit être une date ISO.' })
  dueAt?: string;

  @IsOptional()
  @IsEnum(CrmRelancePriority, { message: 'Priorité invalide.' })
  priority?: CrmRelancePriority;

  @IsOptional()
  @IsEnum(CrmRelanceStatus, { message: 'Statut invalide.' })
  status?: CrmRelanceStatus;
}

/** Filtres liste relances. */
export class ListRelancesQueryDto {
  @IsOptional()
  @IsEnum(CrmRelanceStatus, { message: 'Statut invalide.' })
  status?: CrmRelanceStatus;

  @IsOptional()
  @IsUUID('4', { message: 'profileId doit être un UUID valide.' })
  profileId?: string;

  @IsOptional()
  @Type(() => Number)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  limit?: number = 50;
}
