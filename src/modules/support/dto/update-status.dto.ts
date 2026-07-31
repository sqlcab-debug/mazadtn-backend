import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { SupportStatus } from '../enums/support.enums';

/** DTO de changement de statut d'un ticket (opérateur). */
export class UpdateStatusDto {
  @IsEnum(SupportStatus, {
    message:
      'Statut invalide (open, in_progress, waiting_requester, resolved, closed).',
  })
  status!: SupportStatus;

  /** Note facultative jointe au changement de statut (tracée dans le fil). */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
