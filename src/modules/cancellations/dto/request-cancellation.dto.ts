import { IsEnum, IsString, MaxLength, MinLength } from 'class-validator';
import { CancellationCategory } from '../enums/cancellation.enums';

/**
 * DTO pour POST /admin/sales/:id/request-cancellation
 * et POST /admin/lots/:id/request-cancellation
 * (et leurs équivalents huissier)
 */
export class RequestCancellationDto {
  @IsString({ message: 'Le motif doit être une chaîne de caractères.' })
  @MinLength(20, {
    message: 'Le motif doit contenir au moins 20 caractères (audit juridique).',
  })
  @MaxLength(2000, { message: 'Le motif ne peut pas dépasser 2000 caractères.' })
  reason!: string;

  @IsEnum(CancellationCategory, {
    message:
      'La catégorie doit être l\'une de : LEGAL, ERROR, FRAUD, DUPLICATE, SELLER_REQUEST, FORCE_MAJEURE, OTHER.',
  })
  category!: CancellationCategory;
}
