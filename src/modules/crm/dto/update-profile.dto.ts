import { ArrayMaxSize, IsArray, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { CrmCustomerStatus } from '../enums/crm.enums';

/**
 * Modification manuelle d'un profil CRM (vendeur/acheteur) par un admin.
 * Champs CRM-éditables uniquement (l'identité reste lue depuis `users`).
 * Le statut manuel (ex. « En qualification », « Suspendu ») n'est PAS écrasé par la synchro.
 */
export class UpdateProfileDto {
  @IsOptional()
  @IsEnum(CrmCustomerStatus, { message: 'Statut invalide.' })
  customerStatus?: CrmCustomerStatus;

  @IsOptional()
  @IsArray({ message: 'tags doit être un tableau.' })
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];
}
