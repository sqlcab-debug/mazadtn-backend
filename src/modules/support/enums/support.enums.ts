/**
 * F1.3 — Support Client (Incrément 1)
 *
 * Énumérations du module support. Valeurs miroir des colonnes varchar en base
 * (pas d'enum PostgreSQL natif → évolution additive sans migration de type).
 */

/** Catégorie fonctionnelle du ticket. */
export enum SupportCategory {
  TECHNICAL = 'technical',
  SALE = 'sale',
  PAYMENT = 'payment',
  LEGAL = 'legal',
  ACCOUNT = 'account',
  OTHER = 'other',
}

/** Priorité de traitement. */
export enum SupportPriority {
  LOW = 'low',
  NORMAL = 'normal',
  HIGH = 'high',
  URGENT = 'urgent',
}

/** Cycle de vie du ticket. */
export enum SupportStatus {
  OPEN = 'open',
  IN_PROGRESS = 'in_progress',
  WAITING_REQUESTER = 'waiting_requester',
  RESOLVED = 'resolved',
  CLOSED = 'closed',
}

/**
 * F1.3 multi-espaces — Type métier du ticket (RG-002). Valeurs canoniques minuscules
 * (miroir colonne varchar `type`). 'autre' par défaut. ADDITIF : `category` (Inc 1) conservé.
 */
export enum SupportType {
  VENTE = 'vente',
  LOT = 'lot',
  PAIEMENT = 'paiement',
  PV = 'pv',
  FACTURE = 'facture',
  KYC = 'kyc',
  VALIDATION_HUISSIER = 'validation_huissier',
  VALIDATION_SUPERVISEUR = 'validation_superviseur',
  DOCUMENT = 'document',
  TECHNIQUE = 'technique',
  AUTRE = 'autre',
}

/** Type de message (RG-030 + F1.4 EVOL 2). */
export enum SupportMessageType {
  PUBLIC = 'public',
  INTERNAL_NOTE = 'internal_note',
  SYSTEM = 'system',
  OFFICIAL_BAILIFF = 'official_bailiff',
}

/**
 * F1.4 EVOL 4 — SLA par priorité (heures). Réponse / résolution.
 * Valeurs de référence (seed support_sla) ; le calcul lit la table en base.
 */
export const SUPPORT_SLA_DEFAULTS: Record<string, { response: number; resolution: number }> = {
  critical: { response: 4, resolution: 24 },
  high: { response: 24, resolution: 72 },
  normal: { response: 72, resolution: 168 }, // 7 j
  low: { response: 168, resolution: 720 }, // 7 j / 30 j
};

/** Mappe la priorité interne (urgent) vers la clé SLA (critical). */
export function slaKeyForPriority(priority: string): string {
  const p = String(priority || '').toLowerCase();
  if (p === 'urgent' || p === 'critical') return 'critical';
  if (p === 'high') return 'high';
  if (p === 'low') return 'low';
  return 'normal';
}

/** Rôles AUTORISÉS à créer/suivre un ticket côté demandeur (multi-espaces). */
export const SUPPORT_REQUESTER_ROLES = ['bailiff', 'supervisor', 'seller'] as const;

/** Statuts considérés « actifs » (à traiter) pour les compteurs. */
export const SUPPORT_ACTIVE_STATUSES: SupportStatus[] = [
  SupportStatus.OPEN,
  SupportStatus.IN_PROGRESS,
  SupportStatus.WAITING_REQUESTER,
];
