import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  BailiffFeePricingMode,
  BailiffInvoiceType,
  BailiffPaymentMethod,
} from '../enums/billing.enums';

const INVOICE_TYPES = Object.values(BailiffInvoiceType);
const PRICING_MODES = Object.values(BailiffFeePricingMode);
const PAYMENT_METHODS = Object.values(BailiffPaymentMethod);

/** Création/mise à jour d'un barème (admin). bailiff_id/status volontairement absents côté entrée libre. */
export class CreateFeeRuleDto {
  @IsString() @IsIn(INVOICE_TYPES)
  serviceType!: string;

  @IsOptional() @IsUUID()
  bailiffId?: string;

  @IsOptional() @IsUUID()
  bailiffOfficeId?: string;

  @IsOptional() @IsIn(PRICING_MODES)
  pricingMode?: string;

  @IsOptional() @IsNumber() @Min(0)
  fixedAmount?: number;

  @IsOptional() @IsNumber() @Min(0)
  percentageRate?: number;

  @IsOptional() @IsNumber() @Min(0)
  taxRate?: number;

  @IsOptional() @IsNumber() @Min(0)
  minAmount?: number;

  @IsOptional() @IsNumber() @Min(0)
  maxAmount?: number;
}

/** Enregistrement d'un paiement (admin). */
export class RecordPaymentDto {
  @IsNumber() @Min(0.001)
  amount!: number;

  @IsOptional() @IsIn(PAYMENT_METHODS)
  method?: string;

  @IsOptional() @IsString() @MaxLength(160)
  reference?: string;
}

/** Annulation d'une facture (admin) — raison obligatoire. */
export class CancelInvoiceDto {
  @IsString() @MinLength(5) @MaxLength(2000)
  reason!: string;
}

/** Facture manuelle (admin). */
export class ManualInvoiceDto {
  @IsUUID()
  bailiffId!: string;

  @IsOptional() @IsIn(INVOICE_TYPES)
  invoiceType?: string;

  @IsOptional() @IsNumber() @Min(0)
  baseAmount?: number;

  @IsOptional() @IsUUID()
  saleId?: string;

  @IsOptional() @IsUUID()
  lotId?: string;

  @IsOptional() @IsString() @MaxLength(2000)
  note?: string;
}

/** Filtres de liste (query). */
export class ListInvoicesQueryDto {
  @IsOptional() @IsString() @MaxLength(40)
  status?: string;

  @IsOptional() @IsString() @MaxLength(40)
  type?: string;

  @IsOptional() @IsUUID()
  bailiffId?: string;
}
