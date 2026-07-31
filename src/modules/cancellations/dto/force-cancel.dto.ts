import { IsBoolean, IsEnum, IsString, MaxLength, MinLength } from 'class-validator';
import { CancellationCategory } from '../enums/cancellation.enums';

/**
 * DTO pour POST /admin/{sales|lots}/:id/force-cancel
 * Réservé SUPER_ADMIN — bypass workflow huissier.
 * Cas critique : fraude majeure, contenu illégal, ordre judiciaire.
 */
export class ForceCancelDto {
  @IsString()
  @MinLength(50, {
    message:
      'Le motif FORCE_CANCEL doit contenir au moins 50 caractères (justification juridique).',
  })
  @MaxLength(4000)
  reason!: string;

  @IsEnum(CancellationCategory)
  category!: CancellationCategory;

  @IsString()
  @MinLength(50, {
    message:
      'La justification FORCE_CANCEL doit contenir au moins 50 caractères (décision admin / autorité).',
  })
  @MaxLength(4000)
  justification!: string;

  @IsBoolean()
  confirmCritical!: boolean; // doit être true (double-confirmation côté frontend)
}
