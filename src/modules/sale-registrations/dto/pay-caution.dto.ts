import { IsIn, IsNotEmpty, IsOptional, IsString, Length } from 'class-validator';
import { Transform } from 'class-transformer';

export class PayCautionDto {
  @IsString()
  @IsNotEmpty({ message: 'Le moyen de paiement est obligatoire' })
  @IsIn(['virement', 'cheque', 'especes', 'carte', 'en_ligne'], {
    message: 'Moyen de paiement invalide. Valeurs: virement, cheque, especes, carte, en_ligne',
  })
  payment_method: string;

  @IsOptional()
  @IsString()
  @Length(0, 255)
  @Transform(({ value }) => String(value || '').trim())
  transaction_ref?: string;

  @IsOptional()
  @IsString()
  @Length(0, 1000)
  @Transform(({ value }) => String(value || '').trim())
  notes?: string;
}
