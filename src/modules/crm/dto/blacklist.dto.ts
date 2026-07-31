import { IsString, MaxLength, MinLength } from 'class-validator';

export class BlacklistDto {
  @IsString({ message: 'Le motif doit être une chaîne de caractères.' })
  @MinLength(3, { message: 'Le motif doit contenir au moins 3 caractères.' })
  @MaxLength(500, { message: 'Le motif ne peut pas dépasser 500 caractères.' })
  reason!: string;
}
