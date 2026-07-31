import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * DTO d'assignation d'un ticket à un opérateur.
 * Sans `assignedToId` → assignation à l'opérateur courant (soi-même).
 */
export class AssignDto {
  @IsOptional()
  @IsUUID('4', { message: 'assignedToId doit être un UUID.' })
  assignedToId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  assignedToName?: string;
}
