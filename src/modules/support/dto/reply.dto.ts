import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** DTO d'ajout d'un message au fil d'un ticket. */
export class ReplyDto {
  @IsString({ message: 'Le message doit être une chaîne de caractères.' })
  @MinLength(1, { message: 'Le message ne peut pas être vide.' })
  @MaxLength(5000, { message: 'Le message ne peut pas dépasser 5000 caractères.' })
  body!: string;

  /** true → note interne opérateur (jamais exposée au demandeur). */
  @IsOptional()
  @IsBoolean({ message: 'isInternal doit être un booléen.' })
  isInternal?: boolean;
}
