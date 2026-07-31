import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { FraudAlertStatus } from '../enums/fraud.enums';

/** PATCH /admin/fraud/alerts/:id/status */
export class UpdateFraudStatusDto {
  @IsEnum(FraudAlertStatus, {
    message: 'Statut invalide (open, investigating, resolved, dismissed).',
  })
  status!: FraudAlertStatus;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

/** PATCH /admin/fraud/alerts/:id/assign — sans id → auto-assignation. */
export class AssignFraudDto {
  @IsOptional()
  @IsUUID('4', { message: 'assignedToId doit être un UUID.' })
  assignedToId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  assignedToName?: string;
}

/** POST /admin/fraud/alerts/:id/comment */
export class FraudCommentDto {
  @IsString({ message: 'Le commentaire doit être une chaîne.' })
  @MinLength(1, { message: 'Le commentaire ne peut pas être vide.' })
  @MaxLength(5000, { message: 'Le commentaire ne peut pas dépasser 5000 caractères.' })
  body!: string;
}
