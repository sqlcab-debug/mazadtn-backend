import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { CrmNoteType } from '../enums/crm.enums';

export class AddNoteDto {
  @IsOptional()
  @IsEnum(CrmNoteType, { message: 'Type de note invalide.' })
  type?: CrmNoteType;

  @IsString({ message: 'Le commentaire doit être une chaîne de caractères.' })
  @MinLength(1, { message: 'Le commentaire ne peut pas être vide.' })
  @MaxLength(2000, { message: 'Le commentaire ne peut pas dépasser 2000 caractères.' })
  comment!: string;
}

export class UpdateNoteDto {
  @IsOptional()
  @IsEnum(CrmNoteType, { message: 'Type de note invalide.' })
  type?: CrmNoteType;

  @IsOptional()
  @IsString({ message: 'Le commentaire doit être une chaîne de caractères.' })
  @MinLength(1, { message: 'Le commentaire ne peut pas être vide.' })
  @MaxLength(2000, { message: 'Le commentaire ne peut pas dépasser 2000 caractères.' })
  comment?: string;
}
