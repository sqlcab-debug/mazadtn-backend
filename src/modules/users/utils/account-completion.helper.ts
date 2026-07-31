/**
 * Auth-Pro Sprint 1 — État de complétion du compte (source de vérité SERVEUR).
 *
 * Fonction PURE (sans IO, testable) : le backend calcule lui-même les champs manquants.
 * Le frontend ne doit JAMAIS décider qu'un profil est complet à partir d'un seul champ.
 *
 * Convention unique des indicateurs renvoyés par les endpoints d'auth :
 *   needs_profile_completion, needs_phone_verification, needs_terms_acceptance,
 *   account_blocked, is_complete, missing_fields[]
 */

export interface AccountCompletionInput {
  user: {
    firstName?: string | null;
    lastName?: string | null;
    phone?: string | null;
    phoneMobile?: string | null;
    isPhoneVerified?: boolean | null;
    status?: string | null;
    role?: string | null;
  };
  /** Résultat de cgvService.checkAcceptance().required (true = CGU à accepter). */
  termsRequired?: boolean;
  /** Feature flag OTP téléphone (Sprint 4). Défaut false → la vérif tél ne bloque jamais. */
  phoneVerificationEnabled?: boolean;
}

/**
 * ACCOUNT STATE — séparé du RÔLE (Auth 3.5). Le rôle (buyer/seller/admin/bailiff) ne détermine
 * JAMAIS si un compte est complet ; l'état du compte est calculé côté serveur uniquement.
 * PENDING_SELLER_APPROVAL / PENDING_KYC relèvent des sous-systèmes vendeur/KYC (hors auth) et
 * ne sont donc pas dérivés ici — voir docs/auth/auth-final-review.md.
 */
export type AccountState =
  | 'ACTIVE'
  | 'INCOMPLETE'
  | 'PENDING_EMAIL'
  | 'SUSPENDED'
  | 'BLOCKED';

export interface AccountCompletionState {
  missing_fields: string[];
  needs_profile_completion: boolean;
  needs_phone_verification: boolean;
  needs_terms_acceptance: boolean;
  account_blocked: boolean;
  is_complete: boolean;
  /**
   * Téléphone absent — INFORMATIONNEL, non bloquant pour la connexion/complétion.
   * Sert au gate « enchérir » (un numéro est requis pour enchérir, pas pour exister).
   */
  phone_missing: boolean;
  /** État du compte (indépendant du rôle). */
  account_state: AccountState;
}

/** Statuts considérés comme « compte bloqué/suspendu » (insensible à la casse). */
const BLOCKED_STATUSES = new Set([
  'blocked',
  'suspended',
  'banned',
  'disabled',
  'deleted',
  'inactive',
]);

const hasText = (v: unknown): v is string =>
  typeof v === 'string' && v.trim().length > 0;

/**
 * Calcule l'état de complétion à partir de l'utilisateur (données serveur uniquement).
 * PURE : aucune dépendance réseau/DB. Les entrées externes (CGU, flag OTP) sont injectées.
 */
export function getAccountCompletionState(
  input: AccountCompletionInput,
): AccountCompletionState {
  const u = input?.user || {};
  const phone = hasText(u.phone)
    ? u.phone
    : hasText(u.phoneMobile)
      ? u.phoneMobile
      : null;

  const missing: string[] = [];
  if (!hasText(u.firstName)) missing.push('first_name');
  if (!hasText(u.lastName)) missing.push('last_name');
  // Le téléphone n'entre PAS dans la complétion de profil (règle métier) : il
  // n'est ni requis à l'inscription ni bloquant à la connexion. Il est exigé
  // UNIQUEMENT pour enchérir (gate dédié côté BidsService + canUserPlaceBid).
  // On expose quand même son absence via `phone_missing` (informationnel, non bloquant).

  const needs_profile_completion = missing.length > 0;

  // Vérification téléphone : NE bloque QUE si le flag OTP est activé (Sprint 4).
  // Tant que le flag est OFF (défaut), needs_phone_verification est toujours false,
  // pour ne casser AUCUN parcours existant.
  const needs_phone_verification =
    input.phoneVerificationEnabled === true &&
    !!phone &&
    u.isPhoneVerified !== true;
  if (needs_phone_verification) missing.push('phone_verification');

  const needs_terms_acceptance = input.termsRequired === true;
  if (needs_terms_acceptance) missing.push('terms_acceptance');

  const status = String(u.status || '').toLowerCase();
  const account_blocked = BLOCKED_STATUSES.has(status);

  const is_complete =
    !needs_profile_completion &&
    !needs_phone_verification &&
    !needs_terms_acceptance &&
    !account_blocked;

  let account_state: AccountState;
  if (['blocked', 'banned', 'deleted'].includes(status)) account_state = 'BLOCKED';
  else if (['suspended', 'disabled', 'inactive'].includes(status)) account_state = 'SUSPENDED';
  else if (status === 'pending_email') account_state = 'PENDING_EMAIL';
  else if (needs_profile_completion || needs_phone_verification || needs_terms_acceptance)
    account_state = 'INCOMPLETE';
  else account_state = 'ACTIVE';

  return {
    missing_fields: missing,
    needs_profile_completion,
    needs_phone_verification,
    needs_terms_acceptance,
    account_blocked,
    is_complete,
    phone_missing: !phone,
    account_state,
  };
}

/** Flag ENV du sprint OTP (Sprint 4). Défaut OFF → aucune vérification tél bloquante. */
export function phoneOtpEnabled(): boolean {
  return String(process.env.PHONE_OTP_ENABLED || '').toLowerCase() === 'true';
}
