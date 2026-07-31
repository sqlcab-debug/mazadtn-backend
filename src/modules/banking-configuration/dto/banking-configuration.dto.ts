import {
  IsString, IsOptional, IsEmail, IsInt, Min, Max, MaxLength, MinLength,
  Matches, IsISO8601, IsIn,
} from 'class-validator';

const IBAN_RE = /^[A-Z]{2}[0-9A-Z]{13,32}$/;      // format IBAN normalisé (sans espaces)
const BIC_RE = /^[A-Z0-9]{8}([A-Z0-9]{3})?$/;      // BIC 8 ou 11
const CURRENCY_RE = /^[A-Z]{3}$/;                  // ISO 4217
const COUNTRY_RE = /^[A-Z]{2}$/;                   // ISO 3166-1 alpha-2
const REF_PATTERN_RE = /^[A-Za-z0-9\-{}]+$/;       // pattern : variables + tirets/alnum

/** Champs communs (création/mise à jour). forbidNonWhitelisted global → tout champ inconnu = 400. */
export class UpsertBankingConfigurationDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200)
  beneficiaryName?: string;

  @IsOptional() @IsString() @MinLength(2) @MaxLength(200)
  bankName?: string;

  @IsOptional() @IsString() @MaxLength(200)
  bankBranch?: string;

  @IsOptional() @IsString() @Matches(IBAN_RE, { message: 'IBAN invalide (format normalisé, sans espaces).' }) @MaxLength(60)
  iban?: string;

  @IsOptional() @IsString() @Matches(BIC_RE, { message: 'BIC/SWIFT invalide (8 ou 11 caractères).' })
  bicSwift?: string;

  @IsOptional() @IsString() @MaxLength(300)
  bankAddress?: string;

  @IsOptional() @IsString() @Matches(COUNTRY_RE, { message: 'Code pays ISO 3166-1 alpha-2 requis.' })
  countryCode?: string;

  @IsOptional() @IsString() @Matches(CURRENCY_RE, { message: 'Code devise ISO 4217 requis.' })
  currencyCode?: string;

  @IsOptional() @IsString() @MaxLength(120)
  accountReferenceLabel?: string;

  @IsOptional() @IsString() @MaxLength(40) @Matches(/^[A-Za-z0-9\-]*$/, { message: 'Préfixe : lettres/chiffres/tirets.' })
  accountReferencePrefix?: string;

  @IsOptional() @IsString() @MaxLength(200) @Matches(REF_PATTERN_RE, { message: 'Pattern : variables autorisées + [A-Za-z0-9-].' })
  accountReferencePattern?: string;

  @IsOptional() @IsString() @MaxLength(120)
  accountReferenceExample?: string;

  @IsOptional() @IsEmail({}, { message: 'E-mail comptabilité invalide.' }) @MaxLength(200)
  accountingEmail?: string;

  @IsOptional() @IsString() @MaxLength(60) @Matches(/^[0-9+()\-\s]*$/, { message: 'Téléphone : chiffres et + ( ) - espace.' })
  accountingPhone?: string;

  @IsOptional() @IsInt() @Min(1) @Max(8760)
  paymentDeadlineHours?: number;

  @IsOptional() @IsString() @MaxLength(4000)
  paymentInstructions?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  proofUploadInstructions?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  buyerPortalInstructions?: string;

  @IsOptional() @IsISO8601()
  validFrom?: string;

  @IsOptional() @IsISO8601()
  validUntil?: string;
}

export class UpdateBankingConfigurationDto extends UpsertBankingConfigurationDto {
  @IsOptional() @IsInt() @Min(1)
  version?: number; // verrou optimiste
}

export class ActivateBankingConfigurationDto {
  @IsString() @MinLength(3) @MaxLength(300)
  reason: string; // raison de modification obligatoire à l'activation
}

export class PreviewBankingConfigurationDto {
  @IsOptional() @IsIn(['html', 'text', 'mobile'])
  format?: 'html' | 'text' | 'mobile';
}

/** Suppression LOGIQUE (corbeille) — motif obligatoire + confirmation forte « SUPPRIMER ». */
export class DeleteBankingConfigurationDto {
  @IsString() @MinLength(10) @MaxLength(500)
  reason: string;

  @IsString() @IsIn(['SUPPRIMER'], { message: 'Confirmation requise : saisir SUPPRIMER.' })
  confirmation: string;

  @IsOptional() @IsInt() @Min(1)
  version?: number; // verrou optimiste
}

/** Restauration depuis la corbeille → repasse en DRAFT (jamais ACTIVE). */
export class RestoreBankingConfigurationDto {
  @IsString() @MinLength(3) @MaxLength(500)
  reason: string;

  @IsOptional() @IsInt() @Min(1)
  version?: number;
}
