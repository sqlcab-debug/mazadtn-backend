import { IsBoolean, IsOptional, IsString, Length } from 'class-validator';
import { Transform } from 'class-transformer';

export class RegisterForSaleDto {
  /** Nom affiché de l'acheteur (optionnel — on utilise le profil sinon) */
  @IsOptional()
  @IsString()
  @Length(0, 200)
  @Transform(({ value }) => String(value || '').trim())
  buyer_name?: string;

  /**
   * Critère A4 (RG inscription vente) : acceptation « CGV + conditions de la
   * vente » via une case unique. Optionnel dans le DTO pour renvoyer un message
   * métier clair (et pas une 400 de validation), mais DOIT valoir true — sinon
   * le service refuse l'inscription.
   */
  @IsOptional()
  @IsBoolean()
  accept_terms?: boolean;
}
