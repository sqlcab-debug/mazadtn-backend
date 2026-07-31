/**
 * Sprint V4-A — Workflow humain de traitement des anomalies (case management).
 *
 * LOGIQUE PURE (aucune I/O) : state machine, garde-fous de transition, RBAC de haut niveau.
 * V4-A n'exécute JAMAIS de correction métier : il organise responsabilité, prise en charge,
 * commentaires, demande de correction, revue, résolution/rejet/classement, historique.
 *
 * Gaté par WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED (OFF par défaut). Quand OFF, seules les
 * COMMANDES de traitement sont indisponibles ; l'audit read-only V3.1 continue de fonctionner.
 */

export const CASE_FLAG_ENV = 'WORKFLOW_AUDIT_CASE_MANAGEMENT_ENABLED';
export function isCaseManagementEnabled(): boolean {
  return String(process.env[CASE_FLAG_ENV] || '').trim().toLowerCase() === 'true';
}

/** Statuts de traitement d'un finding (objet de GOUVERNANCE — jamais l'état d'une vente/lot/paiement). */
export const CASE_STATUS = {
  OPEN: 'OPEN',
  ASSIGNED: 'ASSIGNED',
  IN_PROGRESS: 'IN_PROGRESS',
  CORRECTION_REQUESTED: 'CORRECTION_REQUESTED',
  READY_FOR_REVIEW: 'READY_FOR_REVIEW',
  UNDER_REVIEW: 'UNDER_REVIEW',
  RESOLVED: 'RESOLVED',
  DISMISSED: 'DISMISSED',
} as const;
export type CaseStatus = (typeof CASE_STATUS)[keyof typeof CASE_STATUS];

export const TERMINAL_STATUSES: string[] = [CASE_STATUS.RESOLVED, CASE_STATUS.DISMISSED];

export type CaseAction =
  | 'ASSIGN' | 'TAKE_OWNERSHIP' | 'START_WORK' | 'REQUEST_CORRECTION'
  | 'SUBMIT_FOR_REVIEW' | 'START_REVIEW' | 'APPROVE_RESOLUTION'
  | 'REJECT_RESOLUTION' | 'DISMISS' | 'REOPEN';

/** Type d'action journalisée dans workflow_audit_actions (append-only). */
export const ACTION_LOG: Record<CaseAction, string> = {
  ASSIGN: 'FINDING_ASSIGNED',
  TAKE_OWNERSHIP: 'FINDING_OWNERSHIP_TAKEN',
  START_WORK: 'FINDING_WORK_STARTED',
  REQUEST_CORRECTION: 'FINDING_CORRECTION_REQUESTED',
  SUBMIT_FOR_REVIEW: 'FINDING_SUBMITTED_FOR_REVIEW',
  START_REVIEW: 'FINDING_REVIEW_STARTED',
  APPROVE_RESOLUTION: 'FINDING_RESOLVED',
  REJECT_RESOLUTION: 'FINDING_RESOLUTION_REJECTED',
  DISMISS: 'FINDING_DISMISSED',
  REOPEN: 'FINDING_REOPENED',
};

const ADMIN_ROLES = ['admin', 'super_admin'];

export interface TransitionDef {
  action: CaseAction;
  from: string[];
  to: CaseStatus;
  /** Rôles administratifs autorisés en toutes circonstances. */
  adminRoles: string[];
  /** Le responsable assigné / propriétaire de périmètre peut-il déclencher (non-admin) ? */
  selfAllowed: boolean;
  reasonRequired: boolean;
  /** Nécessite un commentaire/preuve (submit review). */
  evidenceRequired: boolean;
}

/** Matrice officielle des transitions (state machine explicite). */
export const TRANSITIONS: TransitionDef[] = [
  { action: 'ASSIGN', from: ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'CORRECTION_REQUESTED'], to: CASE_STATUS.ASSIGNED, adminRoles: ADMIN_ROLES, selfAllowed: false, reasonRequired: false, evidenceRequired: false },
  { action: 'TAKE_OWNERSHIP', from: ['OPEN', 'ASSIGNED'], to: CASE_STATUS.ASSIGNED, adminRoles: ADMIN_ROLES, selfAllowed: true, reasonRequired: false, evidenceRequired: false },
  { action: 'START_WORK', from: ['ASSIGNED'], to: CASE_STATUS.IN_PROGRESS, adminRoles: ADMIN_ROLES, selfAllowed: true, reasonRequired: false, evidenceRequired: false },
  { action: 'REQUEST_CORRECTION', from: ['IN_PROGRESS'], to: CASE_STATUS.CORRECTION_REQUESTED, adminRoles: ADMIN_ROLES, selfAllowed: true, reasonRequired: true, evidenceRequired: false },
  { action: 'SUBMIT_FOR_REVIEW', from: ['CORRECTION_REQUESTED', 'IN_PROGRESS'], to: CASE_STATUS.READY_FOR_REVIEW, adminRoles: ADMIN_ROLES, selfAllowed: true, reasonRequired: false, evidenceRequired: true },
  { action: 'START_REVIEW', from: ['READY_FOR_REVIEW'], to: CASE_STATUS.UNDER_REVIEW, adminRoles: ADMIN_ROLES, selfAllowed: false, reasonRequired: false, evidenceRequired: false },
  { action: 'APPROVE_RESOLUTION', from: ['UNDER_REVIEW'], to: CASE_STATUS.RESOLVED, adminRoles: ADMIN_ROLES, selfAllowed: false, reasonRequired: true, evidenceRequired: false },
  { action: 'REJECT_RESOLUTION', from: ['UNDER_REVIEW'], to: CASE_STATUS.CORRECTION_REQUESTED, adminRoles: ADMIN_ROLES, selfAllowed: false, reasonRequired: true, evidenceRequired: false },
  { action: 'DISMISS', from: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'], to: CASE_STATUS.DISMISSED, adminRoles: ADMIN_ROLES, selfAllowed: false, reasonRequired: true, evidenceRequired: false },
  { action: 'REOPEN', from: ['RESOLVED', 'DISMISSED'], to: CASE_STATUS.OPEN, adminRoles: ['super_admin'], selfAllowed: false, reasonRequired: true, evidenceRequired: false },
];

export function findTransition(action: CaseAction, currentStatus: string): TransitionDef | null {
  return TRANSITIONS.find((t) => t.action === action && t.from.includes(String(currentStatus))) || null;
}

export const DISMISS_CODES = ['FALSE_POSITIVE', 'ACCEPTED_EXCEPTION', 'NOT_APPLICABLE', 'DUPLICATE', 'OTHER'] as const;
export type DismissCode = (typeof DISMISS_CODES)[number];

export const RECHECK = { PASS: 'PASS', STILL_DETECTED: 'STILL_DETECTED', UNAVAILABLE: 'UNAVAILABLE' } as const;

/** Mapping owner_type (référentiel) → rôle utilisateur attendu pour l'assignation. */
export const OWNER_ROLE: Record<string, string | null> = {
  HUISSIER: 'bailiff',
  SUPERVISEUR: 'supervisor',
  ADMIN: 'admin', // admin OU super_admin (validé séparément)
  TECHNIQUE: null, // aucun rôle utilisateur « technique » — file logique non assignée (décision documentée)
};

export const COMMENT_TYPES = ['INTERNAL_NOTE', 'CORRECTION_NOTE', 'REVIEW_NOTE'] as const;
export type CommentType = (typeof COMMENT_TYPES)[number];

const isAdmin = (role?: string) => ADMIN_ROLES.includes(String(role || '').toLowerCase());
const isSuperAdmin = (role?: string) => String(role || '').toLowerCase() === 'super_admin';

export interface GuardInput {
  action: CaseAction;
  currentStatus: string;
  actorRole?: string;
  actorId?: string;
  finding: {
    owner: string; legal_impact?: boolean; financial_impact?: boolean;
    severity?: string; assigned_to?: string | null; status: string;
  };
  reason?: string | null;
  reasonCode?: string | null;
  comment?: string | null;
  recheck?: string | null; // pour APPROVE_RESOLUTION
  actorInScope?: boolean;   // périmètre (calculé côté serveur pour huissier/superviseur)
}

/**
 * Décide si une transition est autorisée. LOGIQUE PURE (aucune I/O).
 * Retourne { allowed, to?, error?, needsBusinessDecision? }.
 */
export function evaluateTransition(input: GuardInput): { allowed: boolean; to?: CaseStatus; error?: string; needsBusinessDecision?: boolean } {
  const { action, currentStatus, actorRole, actorId, finding } = input;
  const t = findTransition(action, currentStatus);
  if (!t) return { allowed: false, error: `Transition ${action} interdite depuis le statut ${currentStatus}.` };

  const role = String(actorRole || '').toLowerCase();
  const admin = isAdmin(role);

  // RBAC de base
  if (t.adminRoles.length && !t.adminRoles.includes(role)) {
    // action admin-only : autoriser seulement si selfAllowed + responsable légitime
    if (!t.selfAllowed) return { allowed: false, error: `Action ${action} réservée à ${t.adminRoles.join('/')}.` };
    const isAssignee = actorId && finding.assigned_to && actorId === finding.assigned_to;
    const roleMatchesOwner = OWNER_ROLE[String(finding.owner).toUpperCase()] === role
      || (String(finding.owner).toUpperCase() === 'ADMIN' && admin);
    if (!isAssignee && !roleMatchesOwner) return { allowed: false, error: `Action ${action} réservée au responsable assigné.` };
    // Périmètre serveur obligatoire pour huissier/superviseur
    if ((role === 'bailiff' || role === 'supervisor') && input.actorInScope === false) {
      return { allowed: false, error: 'Finding hors de votre périmètre.' };
    }
  }

  // Justification / preuve requises
  if (t.reasonRequired && !String(input.reason || '').trim() && !String(input.reasonCode || '').trim()) {
    return { allowed: false, error: `Une justification est obligatoire pour ${action}.` };
  }
  if (t.evidenceRequired && !String(input.comment || '').trim()) {
    return { allowed: false, error: `Un commentaire est obligatoire pour ${action}.` };
  }

  // DISMISS : reasonCode structuré + garde CRITICAL + impact juridique/financier non silencieux
  if (action === 'DISMISS') {
    if (!DISMISS_CODES.includes(String(input.reasonCode) as DismissCode)) {
      return { allowed: false, error: 'reasonCode de classement invalide.' };
    }
    if (String(finding.severity || '').toUpperCase() === 'CRITICAL' && !isSuperAdmin(role)) {
      return { allowed: false, error: 'Classement d\'une anomalie CRITICAL réservé au SUPER_ADMIN.' };
    }
    if ((finding.legal_impact || finding.financial_impact) && !String(input.reason || '').trim()) {
      return { allowed: false, error: 'Classement d\'une anomalie à impact juridique/financier : justification détaillée obligatoire.' };
    }
  }

  // APPROVE_RESOLUTION : recheck + séparation des responsabilités (impact juridique/financier)
  let needsBusinessDecision = false;
  if (action === 'APPROVE_RESOLUTION') {
    if (input.recheck === RECHECK.STILL_DETECTED) return { allowed: false, error: 'Recheck : la règle est TOUJOURS détectée — résolution refusée.' };
    if (input.recheck === RECHECK.UNAVAILABLE) return { allowed: false, error: 'Recheck indisponible — résolution bloquée (revue manuelle).' };
    if (input.recheck !== RECHECK.PASS) return { allowed: false, error: 'Recheck non concluant — résolution bloquée.' };
    if (finding.legal_impact || finding.financial_impact) {
      // Séparation : le valideur ne doit pas être le responsable ayant traité.
      if (actorId && finding.assigned_to && actorId === finding.assigned_to) {
        return { allowed: false, error: 'Séparation des responsabilités : le valideur ne peut pas être le responsable qui a traité l\'anomalie (impact juridique/financier).' };
      }
      // Autorité fine juridique/financière non modélisée → ADMIN/SUPER_ADMIN temporaire.
      needsBusinessDecision = true;
    }
  }

  return { allowed: true, to: t.to, needsBusinessDecision };
}
