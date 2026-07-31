/**
 * Dunning (relances de paiement) — logique PURE et testable.
 *
 * Cadence : une relance par « offset » (jours après l'échéance). Chaque offset =
 * une relance. Idempotent au niveau appelant : au plus 1 relance / jour / paiement,
 * plafonné à `offsets.length`. Aucune I/O ici — décision seule.
 *
 * Phase 1 du traitement du non-paiement (flag PAYMENT_AUTO_RELANCE_ENABLED).
 */

/** Jours après l'échéance où une relance part. [J0, J+2, J+4] → 3 relances max. */
export const RELANCE_OFFSETS_DAYS = [0, 2, 4];

/**
 * Délai de grâce (jours après l'échéance) au-delà duquel un paiement non réglé
 * est en DÉFAUT définitif. 5 = strictement APRÈS la dernière relance (J+4), pour
 * ne jamais relancer et défaillir le même jour. Configurable via PAYMENT_DEFAULT_GRACE_DAYS.
 */
export const PAYMENT_DEFAULT_GRACE_DAYS = 5;

/** Nombre entier de jours (plancher) entre `a` et `b` (a - b). */
export function daysBetween(a: Date, b: Date): number {
  return Math.floor((a.getTime() - b.getTime()) / 86_400_000);
}

export interface RelanceDueInput {
  status: string;
  paymentDeadline: Date | null | undefined;
  relanceCount: number | null | undefined;
  lastRelanceAt: Date | null | undefined;
  now: Date;
  offsets?: number[];
}

/**
 * Une relance doit-elle partir AUJOURD'HUI pour ce paiement ?
 *
 * Règles :
 *  - statut `pending` ou `overdue` uniquement (jamais `paid`/`cancelled`) ;
 *  - échéance dépassée (deadline <= now) ;
 *  - pas déjà au plafond de relances (`relanceCount < offsets.length`) ;
 *  - au plus 1 relance / jour (aucune relance déjà envoyée depuis minuit) ;
 *  - la n-ième relance ne part qu'à partir de son offset (jours depuis l'échéance).
 */
export function isRelanceDue(input: RelanceDueInput): boolean {
  const offsets = input.offsets ?? RELANCE_OFFSETS_DAYS;
  const status = String(input.status || '').toLowerCase();
  if (status !== 'pending' && status !== 'overdue') return false;
  if (!input.paymentDeadline) return false;

  const deadline = new Date(input.paymentDeadline);
  if (deadline.getTime() > input.now.getTime()) return false; // pas encore échu

  const nextIdx = Number(input.relanceCount || 0);
  if (nextIdx >= offsets.length) return false; // plafond atteint

  // Au plus une relance par jour calendaire (fuseau du serveur).
  if (input.lastRelanceAt) {
    const startOfToday = new Date(input.now);
    startOfToday.setHours(0, 0, 0, 0);
    if (new Date(input.lastRelanceAt).getTime() >= startOfToday.getTime()) {
      return false;
    }
  }

  const daysSinceDeadline = daysBetween(input.now, deadline);
  return daysSinceDeadline >= offsets[nextIdx];
}

/**
 * Rôles JAMAIS suspendus automatiquement sur défaut (Phase 3) : personnel interne
 * et vendeurs (une suspension bloque le login → dégâts collatéraux). Seuls les
 * comptes acheteurs « purs » sont éligibles à la suspension auto ; les autres cas
 * sont journalisés pour décision admin.
 */
export const AUTO_SUSPEND_EXCLUDED_ROLES = [
  'admin', 'super_admin', 'superadmin', 'administrator',
  'supervisor', 'bailiff', 'huissier', 'auctioneer', 'seller',
];

/** Le compte de ce rôle peut-il être suspendu automatiquement sur défaut ? Pur. */
export function canAutoSuspendRole(role: string | null | undefined): boolean {
  return !AUTO_SUSPEND_EXCLUDED_ROLES.includes(String(role || '').toLowerCase());
}

export interface PaymentDefaultInput {
  status: string;
  paymentDeadline: Date | null | undefined;
  now: Date;
  graceDays?: number;
}

/**
 * Le paiement est-il en DÉFAUT définitif aujourd'hui ? (non réglé au-delà du délai
 * de grâce). Statut `pending` ou `overdue` uniquement, échéance dépassée depuis
 * >= graceDays jours. PUR — aucune I/O.
 */
export function isPaymentDefaulted(input: PaymentDefaultInput): boolean {
  const grace = input.graceDays ?? PAYMENT_DEFAULT_GRACE_DAYS;
  const status = String(input.status || '').toLowerCase();
  if (status !== 'pending' && status !== 'overdue') return false;
  if (!input.paymentDeadline) return false;
  const deadline = new Date(input.paymentDeadline);
  if (deadline.getTime() > input.now.getTime()) return false;
  return daysBetween(input.now, deadline) >= grace;
}
