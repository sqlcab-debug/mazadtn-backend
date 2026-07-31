import { BAILIFF_ROLE_ALIASES } from '../../../common/auth/role-aliases';

/**
 * Enums du module Facturation Huissier (bailiff-billing).
 * Valeurs stockées en base en VARCHAR (pas d'enum PG) pour souplesse de migration.
 */

/** Types de facture huissier */
export enum BailiffInvoiceType {
  LEGAL_VALIDATION = 'LEGAL_VALIDATION',
  OFFICIAL_PV = 'OFFICIAL_PV',
  SALE_SUPERVISION = 'SALE_SUPERVISION',
  JUDICIAL_SALE = 'JUDICIAL_SALE',
  LOT_CERTIFICATION = 'LOT_CERTIFICATION',
  CANCELLATION_REVIEW = 'CANCELLATION_REVIEW',
  MANUAL_SERVICE = 'MANUAL_SERVICE',
}

/** Statuts d'une facture (annulation = CANCELLED, jamais de suppression physique) */
export enum BailiffInvoiceStatus {
  DRAFT = 'DRAFT',
  ISSUED = 'ISSUED',
  PAID = 'PAID',
  PARTIALLY_PAID = 'PARTIALLY_PAID',
  OVERDUE = 'OVERDUE',
  CANCELLED = 'CANCELLED',
}

/** Méthodes de paiement / règlement */
export enum BailiffPaymentMethod {
  BANK_TRANSFER = 'BANK_TRANSFER',
  ONLINE_PAYMENT = 'ONLINE_PAYMENT',
  CASH = 'CASH',
  INTERNAL_SETTLEMENT = 'INTERNAL_SETTLEMENT',
  MANUAL_ADJUSTMENT = 'MANUAL_ADJUSTMENT',
}

/** Statut d'un paiement (reversement possible sans suppression) */
export enum BailiffPaymentStatus {
  RECORDED = 'RECORDED',
  REVERSED = 'REVERSED',
}

/** Mode de tarification d'un barème d'honoraires */
export enum BailiffFeePricingMode {
  FIXED = 'FIXED',
  PERCENTAGE = 'PERCENTAGE',
  FIXED_PLUS_PERCENTAGE = 'FIXED_PLUS_PERCENTAGE',
  PER_LOT = 'PER_LOT',
}

/** Types de mouvement de portefeuille (registre append-only) */
export enum BailiffWalletTransactionType {
  INVOICE_CREATED = 'INVOICE_CREATED',
  PAYMENT_RECEIVED = 'PAYMENT_RECEIVED',
  PAYOUT_SENT = 'PAYOUT_SENT',
  COMMISSION_DEDUCTED = 'COMMISSION_DEDUCTED',
  REFUND = 'REFUND',
  MANUAL_ADJUSTMENT = 'MANUAL_ADJUSTMENT',
  BLOCKED_AMOUNT = 'BLOCKED_AMOUNT',
  UNBLOCKED_AMOUNT = 'UNBLOCKED_AMOUNT',
}

/** Rôles consommés par le module (alias huissier) */
// P0-16 : source unique de vérité (alias huissier centralisés)
export const BAILIFF_BILLING_ROLES: readonly string[] = [...BAILIFF_ROLE_ALIASES];
