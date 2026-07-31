import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SupportCategory, SupportPriority, SupportType } from '../enums/support.enums';

/** DTO de création d'un ticket (demandeur huissier/superviseur). */
export class CreateTicketDto {
  @IsString({ message: 'Le sujet doit être une chaîne de caractères.' })
  @MinLength(5, { message: 'Le sujet doit contenir au moins 5 caractères.' })
  @MaxLength(200, { message: 'Le sujet ne peut pas dépasser 200 caractères.' })
  subject!: string;

  @IsString({ message: 'La description doit être une chaîne de caractères.' })
  @MinLength(10, { message: 'La description doit contenir au moins 10 caractères.' })
  @MaxLength(5000, { message: 'La description ne peut pas dépasser 5000 caractères.' })
  description!: string;

  @IsOptional()
  @IsEnum(SupportCategory, {
    message: 'Catégorie invalide (technical, sale, payment, legal, account, other).',
  })
  category?: SupportCategory;

  @IsOptional()
  @IsEnum(SupportType, { message: 'Type invalide (RG-002).' })
  type?: SupportType;

  @IsOptional()
  @IsEnum(SupportPriority, {
    message: 'Priorité invalide (low, normal, high, urgent).',
  })
  priority?: SupportPriority;

  @IsOptional()
  @IsUUID('4', { message: 'related_sale_id doit être un UUID.' })
  relatedSaleId?: string;

  @IsOptional()
  @IsUUID('4', { message: 'related_lot_id doit être un UUID.' })
  relatedLotId?: string;

  @IsOptional()
  @IsUUID('4', { message: 'paymentId doit être un UUID.' })
  paymentId?: string;

  @IsOptional()
  @IsUUID('4', { message: 'legalDocumentId doit être un UUID.' })
  legalDocumentId?: string;
}

/**
 * DTO de création par un opérateur POUR LE COMPTE d'un demandeur
 * (canal téléphone/email — phase de lancement). Le demandeur n'a pas de compte
 * connecté ici, donc on saisit son identité en texte + son rôle.
 */
export class AdminCreateTicketDto extends CreateTicketDto {
  @IsIn(['bailiff', 'supervisor', 'seller'], {
    message: 'Le rôle du demandeur doit être bailiff, supervisor ou seller.',
  })
  requesterRole!: 'bailiff' | 'supervisor' | 'seller';

  @IsOptional()
  @IsString({ message: 'Le nom du demandeur doit être une chaîne.' })
  @MaxLength(150)
  requesterName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(190)
  requesterEmail?: string;
}
