import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * Support-Assign — assignation/réassignation d'un ticket à un opérateur.
 * Le rôle cible est déterminé côté serveur (autoritaire), pas par le client.
 */
export class AssignTicketDto {
  @IsUUID('4', { message: 'assignedToId doit être un UUID valide.' })
  assignedToId!: string;

  @IsOptional()
  @IsString({ message: 'Le commentaire doit être une chaîne.' })
  @MaxLength(1000, { message: 'Le commentaire ne peut pas dépasser 1000 caractères.' })
  comment?: string;
}
