/**
 * Cutoff dates des features (Phase 4 refinement — 2026-05-23)
 *
 * Ces dates correspondent à l'activation en prod des features juridiques.
 * Les ventes créées AVANT la date d'activation sont "héritées" : l'absence
 * de la feature n'est pas un bug runtime, juste de la dette historique.
 *
 * Les règles concernées downgrade leur sévérité quand sale.created_at < cutoff :
 *  - 'medium'/'high' → 'info'  (visible mais n'impacte pas le score)
 *  - blocking → false
 *
 * Overridable via env vars (pour ajuster sans redeploy si nécessaire).
 */

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}/;

function parseCutoff(envVar: string, defaultIso: string): number {
  const raw = process.env[envVar];
  const iso = raw && ISO_DATE_RE.test(raw) ? raw : defaultIso;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? new Date(defaultIso).getTime() : ms;
}

/**
 * Phase 3A — VersioningService deployed 2026-05-22.
 * Ventes créées avant cette date n'ont pas de sale_versions snapshot.
 */
export const PHASE_3A_VERSIONING_CUTOFF = parseCutoff(
  'WORKFLOW_VERSIONING_CUTOFF',
  '2026-05-22',
);

/**
 * Phase 5B — Ed25519 legal_signatures deployed 2026-05-22.
 * Ventes publiées avant cette date n'ont pas de signature cryptographique.
 */
export const PHASE_5B_SIGNATURES_CUTOFF = parseCutoff(
  'WORKFLOW_SIGNATURES_CUTOFF',
  '2026-05-22',
);

/**
 * Activation stricte du workflow juridique : le fix supervisorPublish (rev:212,
 * 2026-05-23) refuse désormais toute publication sans legal_review row. Les
 * ventes publiées avant ce fix n'étaient pas forcées de passer par le workflow
 * huissier — elles relèvent de la dette historique.
 *
 * Overridable via env var WORKFLOW_LEGAL_CUTOFF (format ISO YYYY-MM-DD).
 */
export const LEGAL_WORKFLOW_CUTOFF = parseCutoff(
  'WORKFLOW_LEGAL_CUTOFF',
  '2026-05-23',
);

/** Helper : true si la vente est antérieure au cutoff donné. */
export function isLegacyBeforeCutoff(sale: any, cutoffMs: number): boolean {
  const createdAt = sale?.created_at || sale?.createdAt;
  if (!createdAt) return true; // pas de date = considère legacy (sécurité)
  const saleMs = new Date(createdAt).getTime();
  if (Number.isNaN(saleMs)) return true;
  return saleMs < cutoffMs;
}
