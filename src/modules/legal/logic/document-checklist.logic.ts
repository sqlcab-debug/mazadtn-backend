/**
 * ÉTAPE 3A HUISSIER — Moteur de checklist documentaire : LOGIQUE PURE.
 *
 * Aucune dépendance Nest / TypeORM / IO : uniquement des fonctions déterministes,
 * unit-testables (document-checklist.logic.spec.ts). Le SERVICE (I/O) s'appuie dessus.
 *
 * RÈGLES CARDINALES (validées par l'utilisateur) :
 *   - Une exigence n'est EFFECTIVE que si status='approved' AND active=true
 *     (et dans sa fenêtre effective_from/effective_to si définie).
 *     → Toute exigence draft/inactive est INVISIBLE : n'entre pas dans la conformité,
 *       n'apparaît jamais « manquante », ne bloque rien, ne crée aucune alerte.
 *   - Conformité : dénominateur = exigences OBLIGATOIRES + APPLICABLES ;
 *     numérateur = celles au statut 'verified'. 'not_applicable' sort du dénominateur
 *     UNIQUEMENT si l'exigence l'autorise (allow_not_applicable). Les statuts
 *     missing/provided/pending_review/rejected/expired ne comptent JAMAIS comme conformes.
 *   - 0 exigence obligatoire → complianceRate = null (jamais un faux 100 %).
 *   - Aucune donnée inventée : tout dérive des lignes réelles.
 */

export const DOC_STATUS = {
  MISSING: 'missing',
  PROVIDED: 'provided',
  PENDING_REVIEW: 'pending_review',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  NOT_APPLICABLE: 'not_applicable',
} as const;

export type DocStatus = (typeof DOC_STATUS)[keyof typeof DOC_STATUS];

export const DOC_STATUS_VALUES: DocStatus[] = Object.values(DOC_STATUS) as DocStatus[];

/** Statuts qui, pour une exigence obligatoire+bloquante, empêchent la validation juridique. */
export const BLOCKING_STATUSES: DocStatus[] = [
  DOC_STATUS.MISSING,
  DOC_STATUS.PROVIDED,
  DOC_STATUS.PENDING_REVIEW,
  DOC_STATUS.REJECTED,
  DOC_STATUS.EXPIRED,
];

/** Statuts « datés » sur lesquels l'expiration dérivée peut s'appliquer. */
const DATED_STATUSES: DocStatus[] = [DOC_STATUS.PROVIDED, DOC_STATUS.PENDING_REVIEW, DOC_STATUS.VERIFIED];

export interface RequirementRow {
  id: string;
  code: string;
  label?: string;
  description?: string | null;
  category?: string | null;
  sale_type?: string | null;
  lot_category_id?: string | null;
  procedure_type?: string | null;
  jurisdiction?: string | null;
  required?: boolean;
  blocking?: boolean;
  allow_not_applicable?: boolean;
  active?: boolean;
  status?: string;
  version?: number;
  effective_from?: string | Date | null;
  effective_to?: string | Date | null;
  display_order?: number | null;
  validity_days?: number | null;
}

export interface SaleContext {
  saleType?: string | null;
  lotCategoryIds?: Array<string | null | undefined>;
  procedureType?: string | null;
  jurisdiction?: string | null;
}

export interface SaleDocRow {
  id: string;
  requirement_id: string;
  requirement_code?: string | null;
  document_id?: string | null;
  status?: string | null;
  expires_at?: string | Date | null;
  submitted_by?: string | null;
  submitted_at?: string | Date | null;
  verified_by?: string | null;
  verified_at?: string | Date | null;
  rejected_by?: string | null;
  rejected_at?: string | Date | null;
  rejection_reason?: string | null;
  correction_comment?: string | null;
  is_not_applicable?: boolean;
}

export interface ChecklistItem {
  requirementId: string;
  code: string;
  label: string;
  description: string | null;
  category: string | null;
  required: boolean;
  blocking: boolean;
  allowNotApplicable: boolean;
  validityDays: number | null;
  displayOrder: number;
  itemId: string | null; // sale_legal_documents.id (null si pas encore persisté)
  documentId: string | null;
  status: DocStatus;
  expiresAt: string | null;
  submittedAt: string | null;
  verifiedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  correctionComment: string | null;
  isNotApplicable: boolean;
}

const ts = (v: any): number => {
  if (!v) return NaN;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? NaN : t;
};
const iso = (v: any): string | null => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** Une exigence est EFFECTIVE (approuvée + active + dans sa fenêtre). */
export function isRequirementEffective(req: RequirementRow, now: number = Date.now()): boolean {
  if (!req) return false;
  if (String(req.status || '').toLowerCase() !== 'approved') return false;
  if (req.active !== true) return false;
  const from = ts(req.effective_from);
  if (!Number.isNaN(from) && from > now) return false;
  const to = ts(req.effective_to);
  if (!Number.isNaN(to) && to < now) return false;
  return true;
}

/**
 * Applicabilité d'une exigence à un dossier. Déterministe.
 *   - lot_category_id renseigné → applicable seulement si un lot du dossier a cette catégorie.
 *   - sale_type renseigné → doit correspondre au type de vente.
 *   - procedure_type renseigné → doit correspondre au type de procédure du contexte.
 *   - jurisdiction renseignée → doit correspondre.
 *   - Un critère renseigné mais ABSENT du contexte → NON applicable (jamais supposé).
 *   - Aucune restriction (tous null) → « général » = toujours applicable.
 */
export function isRequirementApplicable(req: RequirementRow, ctx: SaleContext = {}): boolean {
  const lotCats = new Set(
    (ctx.lotCategoryIds || [])
      .filter((c) => c != null && c !== '')
      .map((c) => String(c).toLowerCase()),
  );
  if (req.lot_category_id) {
    if (!lotCats.has(String(req.lot_category_id).toLowerCase())) return false;
  }
  if (req.sale_type) {
    if (String(req.sale_type).toLowerCase() !== String(ctx.saleType || '').toLowerCase()) return false;
  }
  if (req.procedure_type) {
    if (String(req.procedure_type).toLowerCase() !== String(ctx.procedureType || '').toLowerCase()) return false;
  }
  if (req.jurisdiction) {
    if (String(req.jurisdiction).toLowerCase() !== String(ctx.jurisdiction || '').toLowerCase()) return false;
  }
  return true;
}

/** Exigences EFFECTIVES + APPLICABLES au dossier, triées (display_order puis code). */
export function resolveApplicableRequirements(
  requirements: RequirementRow[] = [],
  ctx: SaleContext = {},
  now: number = Date.now(),
): RequirementRow[] {
  return (Array.isArray(requirements) ? requirements : [])
    .filter((r) => isRequirementEffective(r, now) && isRequirementApplicable(r, ctx))
    .sort(
      (a, b) =>
        (a.display_order ?? 100) - (b.display_order ?? 100) ||
        String(a.code).localeCompare(String(b.code)),
    );
}

/** Statut effectif d'une ligne, en tenant compte de l'expiration dérivée (jamais inventée). */
export function effectiveStatus(row: SaleDocRow | undefined, now: number = Date.now()): DocStatus {
  const raw = String(row?.status || DOC_STATUS.MISSING).toLowerCase() as DocStatus;
  if (!DOC_STATUS_VALUES.includes(raw)) return DOC_STATUS.MISSING;
  // Expiration dérivée : un document daté (provided/pending/verified) dont la validité est
  // dépassée devient 'expired' (sans cron). Ne touche pas rejected/not_applicable/missing.
  const exp = ts(row?.expires_at);
  if (!Number.isNaN(exp) && exp < now && DATED_STATUSES.includes(raw)) {
    return DOC_STATUS.EXPIRED;
  }
  return raw;
}

/**
 * Fusionne les exigences applicables avec les lignes persistées (état par vente).
 * Une exigence sans ligne persistée → status 'missing'. Rien d'inventé.
 */
export function mergeChecklist(
  requirements: RequirementRow[] = [],
  docRows: SaleDocRow[] = [],
  now: number = Date.now(),
): ChecklistItem[] {
  const byReq = new Map<string, SaleDocRow>();
  (docRows || []).forEach((d) => {
    if (d && d.requirement_id) byReq.set(String(d.requirement_id), d);
  });
  return (requirements || []).map((r) => {
    const row = byReq.get(String(r.id));
    return {
      requirementId: r.id,
      code: r.code,
      label: r.label || r.code,
      description: r.description ?? null,
      category: r.category ?? null,
      required: r.required === true,
      blocking: r.blocking === true,
      allowNotApplicable: r.allow_not_applicable !== false,
      validityDays: r.validity_days ?? null,
      displayOrder: r.display_order ?? 100,
      itemId: row?.id ?? null,
      documentId: row?.document_id ?? null,
      status: effectiveStatus(row, now),
      expiresAt: iso(row?.expires_at),
      submittedAt: iso(row?.submitted_at),
      verifiedAt: iso(row?.verified_at),
      rejectedAt: iso(row?.rejected_at),
      rejectionReason: row?.rejection_reason ?? null,
      correctionComment: row?.correction_comment ?? null,
      isNotApplicable: effectiveStatus(row, now) === DOC_STATUS.NOT_APPLICABLE,
    };
  });
}

export interface ComplianceResult {
  requiredCount: number;
  verifiedRequiredCount: number;
  missingRequiredCount: number;
  providedRequiredCount: number;
  pendingRequiredCount: number;
  rejectedRequiredCount: number;
  expiredRequiredCount: number;
  notApplicableRequiredCount: number;
  optionalCount: number;
  complianceRate: number | null;
  isComplete: boolean;
  hasBlockingIssues: boolean;
  blockingItems: Array<{ code: string; label: string; status: DocStatus }>;
}

/**
 * Conformité documentaire. Le dénominateur ne compte que les exigences OBLIGATOIRES
 * dont le statut n'est pas 'not_applicable-autorisé'. 0 obligatoire → complianceRate = null.
 */
export function calculateDocumentCompliance(items: ChecklistItem[] = []): ComplianceResult {
  const list = Array.isArray(items) ? items : [];
  const required = list.filter((i) => i.required);
  const optionalCount = list.length - required.length;

  // not_applicable exclu du dénominateur UNIQUEMENT si l'exigence l'autorise.
  const excludedNA = (i: ChecklistItem) => i.status === DOC_STATUS.NOT_APPLICABLE && i.allowNotApplicable;
  const denomItems = required.filter((i) => !excludedNA(i));

  const count = (s: DocStatus) => required.filter((i) => i.status === s).length;
  const verifiedRequiredCount = count(DOC_STATUS.VERIFIED);
  const requiredCount = denomItems.length;

  const blockingItems = list
    .filter((i) => i.required && i.blocking && !excludedNA(i) && BLOCKING_STATUSES.includes(i.status))
    .map((i) => ({ code: i.code, label: i.label, status: i.status }));

  return {
    requiredCount,
    verifiedRequiredCount,
    missingRequiredCount: count(DOC_STATUS.MISSING),
    providedRequiredCount: count(DOC_STATUS.PROVIDED),
    pendingRequiredCount: count(DOC_STATUS.PENDING_REVIEW),
    rejectedRequiredCount: count(DOC_STATUS.REJECTED),
    expiredRequiredCount: count(DOC_STATUS.EXPIRED),
    notApplicableRequiredCount: count(DOC_STATUS.NOT_APPLICABLE),
    optionalCount,
    complianceRate: requiredCount === 0 ? null : Math.round((verifiedRequiredCount / requiredCount) * 100),
    isComplete: requiredCount === 0 ? true : verifiedRequiredCount === requiredCount,
    hasBlockingIssues: blockingItems.length > 0,
    blockingItems,
  };
}

/** Transitions de statut autorisées pour une revue par l'huissier (garde-fou métier). */
export const REVIEW_TARGET_STATUSES: DocStatus[] = [
  DOC_STATUS.VERIFIED,
  DOC_STATUS.REJECTED,
  DOC_STATUS.PENDING_REVIEW,
  DOC_STATUS.NOT_APPLICABLE,
];
