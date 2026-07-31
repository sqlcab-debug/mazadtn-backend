import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * DTO pour POST /admin/{sales|lots}/:id/reject-cancellation
 * et POST /bailiff/{sales|lots}/:id/reject-cancellation
 */
export class RejectCancellationDto {
  @IsString({ message: 'Le motif de rejet doit être une chaîne de caractères.' })
  @MinLength(20, {
    message: 'Le motif de rejet doit contenir au moins 20 caractères.',
  })
  @MaxLength(2000)
  reason!: string;
}

/**
 * DTO pour POST /bailiff/{sales|lots}/:id/approve-cancellation
 * (le motif d'approbation est optionnel mais traçable)
 */
export class BailiffApproveCancellationDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  decisionReason?: string;
}
