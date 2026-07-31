import { IsUUID } from 'class-validator';

/**
 * Création/synchronisation contrôlée d'un profil CRM pour un utilisateur existant.
 * Le profil est créé (ou rafraîchi) à partir des agrégats métier en lecture seule.
 */
export class CreateProfileDto {
  @IsUUID('4', { message: 'userId doit être un UUID valide.' })
  userId!: string;
}
