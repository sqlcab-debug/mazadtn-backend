import { BAILIFF_ROLE_ALIASES } from '../../../common/auth/role-aliases';

/**
 * MazadTN — Cancellation workflow enums
 * ISO 27001 compliant — all string values are stored as-is in PostgreSQL VARCHAR.
 * Frontend MUST use these same constants (synchronized).
 */

// Statuts Sale/Lot étendus par le workflow d'annulation.
// Les statuts existants ('draft','preparation','active','published','upcoming',
// 'pending','closed','cancelled','sold','unsold') restent inchangés.
export const SALE_STATUS = {
  // Nouveaux statuts pour le workflow d'annulation
  FROZEN: 'frozen',
  CANCELLATION_PENDING: 'cancellation_pending',
  CANCELLED: 'cancelled', // existant — on documente
  LEGAL_DISPUTE_REQUIRED: 'legal_dispute_required',
} as const;

export const LOT_STATUS = {
  FROZEN: 'frozen',
  CANCELLATION_PENDING: 'cancellation_pending',
  CANCELLED: 'cancelled', // existant — on documente
  LEGAL_DISPUTE_REQUIRED: 'legal_dispute_required',
} as const;

// Statuts bloquant les enchères (utilisé par BidsService.create)
export const BID_BLOCKING_STATUSES: string[] = [
  'frozen',
  'cancellation_pending',
  'cancelled',
  'legal_dispute_required',
  'closed',
];

// Statuts d'une demande d'annulation
export enum CancellationStatus {
  REQUESTED = 'REQUESTED', // demande initiale, en attente de validation
  BAILIFF_PENDING = 'BAILIFF_PENDING', // attend décision huissier
  CANCELLATION_PENDING = 'CANCELLATION_PENDING', // huissier OK, attend approbation admin
  LEGAL_DISPUTE_REQUIRED = 'LEGAL_DISPUTE_REQUIRED', // litige juridique ouvert
  APPROVED = 'APPROVED', // finalement approuvée — entité passée en CANCELLED
  REJECTED = 'REJECTED', // refusée — entité restaurée
  CANCELLED = 'CANCELLED', // la demande elle-même est annulée par le demandeur
}

// Statuts considérés comme "actifs" pour le check d'unicité
export const ACTIVE_CANCELLATION_STATUSES: string[] = [
  CancellationStatus.REQUESTED,
  CancellationStatus.BAILIFF_PENDING,
  CancellationStatus.CANCELLATION_PENDING,
  CancellationStatus.LEGAL_DISPUTE_REQUIRED,
];

// Catégories d'annulation
export enum CancellationCategory {
  LEGAL = 'LEGAL',
  ERROR = 'ERROR',
  FRAUD = 'FRAUD',
  DUPLICATE = 'DUPLICATE',
  SELLER_REQUEST = 'SELLER_REQUEST',
  FORCE_MAJEURE = 'FORCE_MAJEURE',
  OTHER = 'OTHER',
}

// Décision huissier
export enum BailiffDecision {
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}

// Statuts de remboursement
export enum RefundStatus {
  NONE = 'NONE',
  REVIEW_REQUIRED = 'REVIEW_REQUIRED',
  REFUND_PENDING = 'REFUND_PENDING',
  REFUNDED = 'REFUNDED',
  REJECTED = 'REJECTED',
}

// Type d'entité ciblée par l'annulation
export enum CancellationEntityType {
  SALE = 'SALE',
  LOT = 'LOT',
}

// Niveau de sévérité audit log
export enum AuditSeverity {
  INFO = 'INFO',
  WARNING = 'WARNING',
  CRITICAL = 'CRITICAL',
}

// Actions d'audit (action column dans activity_logs)
export const AUDIT_ACTIONS = {
  SALE_CANCELLATION_REQUESTED: 'SALE_CANCELLATION_REQUESTED',
  SALE_FROZEN: 'SALE_FROZEN',
  SALE_CANCELLATION_APPROVED: 'SALE_CANCELLATION_APPROVED',
  SALE_CANCELLATION_REJECTED: 'SALE_CANCELLATION_REJECTED',
  SALE_CANCELLED: 'SALE_CANCELLED',
  LOT_CANCELLATION_REQUESTED: 'LOT_CANCELLATION_REQUESTED',
  LOT_FROZEN: 'LOT_FROZEN',
  LOT_CANCELLATION_APPROVED: 'LOT_CANCELLATION_APPROVED',
  LOT_CANCELLATION_REJECTED: 'LOT_CANCELLATION_REJECTED',
  LOT_CANCELLED: 'LOT_CANCELLED',
  BAILIFF_CANCELLATION_APPROVED: 'BAILIFF_CANCELLATION_APPROVED',
  BAILIFF_CANCELLATION_REJECTED: 'BAILIFF_CANCELLATION_REJECTED',
  BAILIFF_SALE_FROZEN: 'BAILIFF_SALE_FROZEN',
  BAILIFF_SALE_CANCELLED: 'BAILIFF_SALE_CANCELLED',
  BAILIFF_LEGAL_DISPUTE_OPENED: 'BAILIFF_LEGAL_DISPUTE_OPENED',
  PAYMENT_REVIEW_REQUIRED: 'PAYMENT_REVIEW_REQUIRED',
  LEGAL_DISPUTE_REQUIRED: 'LEGAL_DISPUTE_REQUIRED',
  FORCE_CANCEL_REQUESTED: 'FORCE_CANCEL_REQUESTED',
  FORCE_CANCEL_EXECUTED: 'FORCE_CANCEL_EXECUTED',
  FORCE_UPDATE_CANCELLED_ENTITY: 'FORCE_UPDATE_CANCELLED_ENTITY',
} as const;

// Rôle BAILIFF (à ajouter au UserRole existant — on l'expose ici pour
// éviter une modification destructive de l'enum global)
export const BAILIFF_ROLE = 'bailiff';
export const SUPER_ADMIN_ROLE = 'super_admin';
export const ADMIN_ROLE = 'admin';
export const SUPERVISOR_ROLE = 'supervisor';

// Sets pratiques pour les guards
export const ADMIN_ROLES = ['admin', 'super_admin', 'superadmin', 'administrator'];
export const SUPERVISOR_ROLES = ['supervisor'];
// P0-16 : source unique de vérité (alias huissier centralisés)
export const BAILIFF_ROLES: string[] = [...BAILIFF_ROLE_ALIASES];
export const ADMIN_OR_SUPERVISOR_ROLES = [...ADMIN_ROLES, ...SUPERVISOR_ROLES];
