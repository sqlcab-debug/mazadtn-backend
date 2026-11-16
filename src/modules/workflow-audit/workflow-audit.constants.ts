/**
 * Sprint V2 — Moteur d'audit Workflow (READ-ONLY métier).
 *
 * Catalogue OFFICIEL des règles (issu de reports/workflow/WORKFLOW_AUDIT_RULE_CATALOG_V1.md).
 * Source unique de vérité : sert au SEED de `workflow_audit_rules` ET aux métadonnées runtime.
 * Le moteur ne MUTE JAMAIS de donnée métier — il n'écrit que runs/findings/actions.
 *
 * Règle absolue : legal_impact=true OU financial_impact=true ⟹ auto_fix_allowed=false.
 * Règles ambiguës (dépendant de DEC-001/DEC-002 ou d'un trou d'audit) : enabled=false,
 * decision_status=RULE_DISABLED_PENDING_DECISION → AUCUN finding actif.
 */

export const WORKFLOW_AUDIT_FLAG_ENV = 'WORKFLOW_AUDIT_ENABLED';

/** Flag maître (conceptuel `workflow.audit.enabled`) — OFF par défaut. */
export function isWorkflowAuditEnabled(): boolean {
  return String(process.env[WORKFLOW_AUDIT_FLAG_ENV] || '').trim().toLowerCase() === 'true';
}

/** Délai de grâce (min) avant de signaler un lot `sold` sans paiement (fenêtre du cron reconcile 5 min). */
export const SOLD_WITHOUT_PAYMENT_GRACE_MINUTES = 15;

/** Borne dure de sécurité : jamais plus de N findings par règle et par run (anti-scan non borné). */
export const MAX_FINDINGS_PER_RULE = 500;

export type Space = 'HUISSIER' | 'SUPERVISEUR' | 'VENTE' | 'ADMIN' | 'TECHNIQUE';
export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type CheckType = 'SQL_CHECK' | 'SERVICE_CHECK' | 'CROSS_ENTITY_CHECK' | 'MANUAL_CHECK';
export type CorrectionMode =
  | 'SELF_FIX'
  | 'RESPONSIBLE_OWNER'
  | 'TECHNICAL_FIX'
  | 'MANUAL_REVIEW';
export type DecisionStatus = 'ACTIVE' | 'RULE_DISABLED_PENDING_DECISION';

export interface RuleDef {
  code: string;
  label: string;
  description: string;
  /** Espaces d'audit qui déclenchent cette règle (scope VENTE = toutes les règles enabled). */
  spaces: Space[];
  entityType: 'SALE' | 'LOT' | 'BID' | 'PAYMENT' | 'LEGAL_REVIEW' | 'CANCELLATION';
  severity: Severity;
  checkType: CheckType;
  owner: Space;
  correctionMode: CorrectionMode;
  legalImpact: boolean;
  financialImpact: boolean;
  enabled: boolean;
  decisionStatus: DecisionStatus;
}

/** auto_fix TOUJOURS false si legal/financial (garde-fou dérivé). */
export function autoFixAllowed(r: Pick<RuleDef, 'legalImpact' | 'financialImpact'>): boolean {
  if (r.legalImpact || r.financialImpact) return false;
  return false; // V2 : aucune auto-correction, quelle que soit la règle.
}

export const RULE_CATALOG: RuleDef[] = [
  {
    code: 'R-A1', label: 'LOT_ACTIVE_IN_CLOSED_SALE',
    description: 'Lot active/upcoming rattaché à une vente closed/cancelled.',
    spaces: ['SUPERVISEUR'], entityType: 'LOT', severity: 'CRITICAL', checkType: 'SQL_CHECK',
    owner: 'TECHNIQUE', correctionMode: 'TECHNICAL_FIX',
    legalImpact: false, financialImpact: false, enabled: true, decisionStatus: 'ACTIVE',
  },
  {
    code: 'R-A2', label: 'LOT_SOLD_WITHOUT_RESERVE',
    description: 'Lot sold alors que le prix de réserve (>0) n\'est pas atteint (isReserveMet).',
    spaces: ['HUISSIER'], entityType: 'LOT', severity: 'CRITICAL', checkType: 'SERVICE_CHECK',
    owner: 'HUISSIER', correctionMode: 'MANUAL_REVIEW',
    legalImpact: true, financialImpact: true, enabled: true, decisionStatus: 'ACTIVE',
  },
  {
    code: 'R-A3', label: 'SALE_ACTIVE_NO_LOT',
    description: 'Vente active sans aucun lot non supprimé.',
    spaces: ['SUPERVISEUR'], entityType: 'SALE', severity: 'HIGH', checkType: 'SQL_CHECK',
    owner: 'SUPERVISEUR', correctionMode: 'RESPONSIBLE_OWNER',
    legalImpact: false, financialImpact: false, enabled: true, decisionStatus: 'ACTIVE',
  },
  {
    code: 'R-A6', label: 'PUBLIC_AND_DELETED',
    description: 'Vente publique (active/upcoming/published) avec deleted_at non nul.',
    spaces: ['SUPERVISEUR'], entityType: 'SALE', severity: 'HIGH', checkType: 'SQL_CHECK',
    owner: 'ADMIN', correctionMode: 'MANUAL_REVIEW',
    legalImpact: false, financialImpact: false, enabled: true, decisionStatus: 'ACTIVE',
  },
  {
    code: 'R-A7', label: 'SALE_WITHOUT_RESPONSIBLE',
    description: 'Vente (non supprimée) sans responsable (created_by NULL) — traçabilité/responsabilité incomplète. Cas typique : vente dupliquée sans reprise du responsable.',
    spaces: ['SUPERVISEUR', 'ADMIN'], entityType: 'SALE', severity: 'MEDIUM', checkType: 'SQL_CHECK',
    owner: 'ADMIN', correctionMode: 'RESPONSIBLE_OWNER',
    legalImpact: false, financialImpact: false, enabled: true, decisionStatus: 'ACTIVE',
  },
  {
    code: 'R-B3', label: 'LEGAL_REVIEW_ORPHAN',
    description: 'Vente en legal_review sans révision juridique active correspondante.',
    spaces: ['SUPERVISEUR'], entityType: 'SALE', severity: 'HIGH', checkType: 'CROSS_ENTITY_CHECK',
    owner: 'SUPERVISEUR', correctionMode: 'RESPONSIBLE_OWNER',
    legalImpact: false, financialImpact: false, enabled: true, decisionStatus: 'ACTIVE',
  },
  {
    code: 'R-B5', label: 'BAILIFF_CONFLICT_OF_INTEREST',
    description: 'Huissier assigné (legal_reviews.bailiff_id) = créateur de la vente (sales.created_by).',
    spaces: ['HUISSIER'], entityType: 'LEGAL_REVIEW', severity: 'CRITICAL', checkType: 'CROSS_ENTITY_CHECK',
    owner: 'HUISSIER', correctionMode: 'MANUAL_REVIEW',
    legalImpact: true, financialImpact: false, enabled: true, decisionStatus: 'ACTIVE',
  },
  {
    code: 'R-C1', label: 'LOT_SOLD_WITHOUT_PAYMENT_ROW',
    description: 'Lot sold (au-delà du délai de grâce reconcile) sans AUCUNE ligne payments. NB: sold+payment pending est NORMAL.',
    spaces: ['SUPERVISEUR', 'HUISSIER'], entityType: 'LOT', severity: 'CRITICAL', checkType: 'CROSS_ENTITY_CHECK',
    owner: 'TECHNIQUE', correctionMode: 'TECHNICAL_FIX',
    legalImpact: false, financialImpact: true, enabled: true, decisionStatus: 'ACTIVE',
  },
  {
    code: 'R-C2', label: 'PAYMENT_ORPHAN',
    description: 'Paiement pending/overdue rattaché à un lot dont le statut n\'est pas sold.',
    spaces: ['SUPERVISEUR'], entityType: 'PAYMENT', severity: 'HIGH', checkType: 'CROSS_ENTITY_CHECK',
    owner: 'ADMIN', correctionMode: 'MANUAL_REVIEW',
    legalImpact: false, financialImpact: true, enabled: true, decisionStatus: 'ACTIVE',
  },
  {
    code: 'R-C3', label: 'DELIVERED_WITHOUT_PAYMENT',
    description: 'Remise delivered alors que payment.status != paid.',
    spaces: ['SUPERVISEUR', 'HUISSIER'], entityType: 'PAYMENT', severity: 'CRITICAL', checkType: 'SQL_CHECK',
    owner: 'ADMIN', correctionMode: 'MANUAL_REVIEW',
    legalImpact: true, financialImpact: true, enabled: true, decisionStatus: 'ACTIVE',
  },
  // ── Règles DÉSACTIVÉES (décision ouverte / trou d'audit) — AUCUN finding actif ──
  {
    code: 'R-B1', label: 'SALE_PUBLIC_WITHOUT_LEGAL_VALIDATION',
    description: 'Dépend de DEC-002 (quelles ventes requièrent la validation huissier). Désactivée en attente de décision.',
    spaces: ['HUISSIER'], entityType: 'SALE', severity: 'CRITICAL', checkType: 'CROSS_ENTITY_CHECK',
    owner: 'HUISSIER', correctionMode: 'MANUAL_REVIEW',
    legalImpact: true, financialImpact: false, enabled: false, decisionStatus: 'RULE_DISABLED_PENDING_DECISION',
  },
  {
    code: 'R-B2', label: 'FLOWB_LEGAL_PUBLISHED_NO_BAILIFF',
    description: 'Dépend de DEC-001 (Flow B by-design ?). Désactivée en attente de décision.',
    spaces: ['HUISSIER'], entityType: 'LEGAL_REVIEW', severity: 'HIGH', checkType: 'SQL_CHECK',
    owner: 'HUISSIER', correctionMode: 'MANUAL_REVIEW',
    legalImpact: true, financialImpact: false, enabled: false, decisionStatus: 'RULE_DISABLED_PENDING_DECISION',
  },
  {
    code: 'R-C4', label: 'ADJUDICATION_WITHOUT_PV',
    description: 'Nécessite d\'abord de combler le trou d\'audit T11 (PV de clôture). Désactivée (100% faux positifs sinon).',
    spaces: ['HUISSIER'], entityType: 'LOT', severity: 'HIGH', checkType: 'CROSS_ENTITY_CHECK',
    owner: 'TECHNIQUE', correctionMode: 'TECHNICAL_FIX',
    legalImpact: true, financialImpact: false, enabled: false, decisionStatus: 'RULE_DISABLED_PENDING_DECISION',
  },
];
