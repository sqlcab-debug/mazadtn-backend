import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, MinLength } from 'class-validator';

export class RegisterBuyerV2Dto {

  @Transform(({ value, obj }) => value || obj.first_name || obj.firstname)
  @IsNotEmpty({ message: 'Le prenom est obligatoire' })
  prenom: string;

  @Transform(({ value, obj }) => value || obj.last_name || obj.lastname)
  @IsNotEmpty({ message: 'Le nom est obligatoire' })
  nom: string;

  @Transform(({ value }) => value?.toLowerCase())
  @IsEmail({}, { message: 'Email invalide' })
  email: string;

  @Transform(({ value, obj }) => value || obj.phone_mobile || obj.phone)
  @IsNotEmpty({ message: 'Téléphone obligatoire' })
  telephone: string;

  @Transform(({ value, obj }) => value || obj.postal_address || obj.adresse)
  @IsNotEmpty({ message: 'Adresse obligatoire' })
  adresse: string;

  @Transform(({ value, obj }) => value || obj.postal_code || obj.zip_code)
  @IsNotEmpty({ message: 'Code postal obligatoire' })
  code_postal: string;

  @Transform(({ value, obj }) => value || obj.city || obj.ville)
  @IsNotEmpty({ message: 'Ville obligatoire' })
  ville: string;

  @Transform(({ value, obj }) => value || obj.country || obj.pays)
  @IsNotEmpty({ message: 'Pays obligatoire' })
  pays: string;

  @MinLength(6, { message: 'Mot de passe trop court' })
  password: string;
}