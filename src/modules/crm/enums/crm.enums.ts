/**
 * CRM Admin MVP — énumérations.
 * 100 % additif. Valeurs alignées sur la spec « Validation finale CRM MVP ».
 */

export enum CrmProfileType {
  BUYER = 'BUYER',
  SELLER = 'SELLER',
  BOTH = 'BOTH',
}

/** Statut commercial (spec : Prospect / En qualification / Actif / VIP / Suspendu / Blacklist). */
export enum CrmCustomerStatus {
  PROSPECT = 'PROSPECT',
  QUALIFICATION = 'QUALIFICATION',
  ACTIVE = 'ACTIVE',
  VIP = 'VIP',
  SUSPENDED = 'SUSPENDED',
  BLACKLIST = 'BLACKLIST',
}

export enum CrmRiskLevel {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
}

/** Type d'interaction d'une note CRM (historique chronologique). */
export enum CrmNoteType {
  APPEL = 'appel',
  EMAIL = 'email',
  RDV = 'rdv',
  CONVENTION_ENVOYEE = 'convention_envoyee',
  CONVENTION_SIGNEE = 'convention_signee',
  VENTE_CREEE = 'vente_creee',
  VENTE_PUBLIEE = 'vente_publiee',
  AUTRE = 'autre',
}

export enum CrmRelancePriority {
  LOW = 'low',
  NORMAL = 'normal',
  HIGH = 'high',
  URGENT = 'urgent',
}

export enum CrmRelanceStatus {
  TODO = 'todo',
  IN_PROGRESS = 'in_progress',
  DONE = 'done',
  CANCELLED = 'cancelled',
}
