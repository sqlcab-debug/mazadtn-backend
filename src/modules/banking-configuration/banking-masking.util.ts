/**
 * BANKING CONFIGURATION CENTER — Masquage des données bancaires sensibles.
 * L'IBAN/BIC complet n'apparaît JAMAIS dans les logs, l'audit ou les erreurs techniques.
 * Autorisé uniquement : DB, réponse API admin dédiée, snapshot, e-mail gagnant, vue acheteur.
 */

/** Masque l'IBAN : garde 4 premiers + 4 derniers, le reste en '*'. Ex. TN59********************0123. */
export function maskIban(iban?: string | null): string {
  const v = String(iban ?? '').replace(/\s+/g, '');
  if (!v) return '';
  if (v.length <= 8) return '*'.repeat(v.length);
  return v.slice(0, 4) + '*'.repeat(v.length - 8) + v.slice(-4);
}

/** Masque le BIC : garde 4 premiers, le reste en '*'. Ex. BIAT****. */
export function maskBic(bic?: string | null): string {
  const v = String(bic ?? '').replace(/\s+/g, '');
  if (!v) return '';
  if (v.length <= 4) return '*'.repeat(v.length);
  return v.slice(0, 4) + '*'.repeat(v.length - 4);
}

/** Ensemble des champs bancaires sensibles à masquer dans les journaux/audit. */
const SENSITIVE_KEYS = new Set(['iban', 'bicSwift', 'bic_swift', 'bic']);

/**
 * Nettoie un objet destiné aux logs/audit : masque IBAN/BIC, ne laisse jamais fuiter
 * la coordonnée complète. Retourne une COPIE ; n'altère pas l'entrée.
 */
export function sanitizeBankingLogPayload<T extends Record<string, any>>(payload?: T | null): Record<string, any> {
  if (!payload || typeof payload !== 'object') return {};
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(payload)) {
    const key = k.toLowerCase();
    if (key === 'iban') out[k] = maskIban(v as any);
    else if (SENSITIVE_KEYS.has(k) || key.includes('bic') || key === 'swift') out[k] = maskBic(v as any);
    else out[k] = v;
  }
  return out;
}

/**
 * Valeurs masquées pour l'audit (changed_fields / previous / new). Ne conserve JAMAIS
 * une valeur bancaire complète : IBAN/BIC masqués, autres champs conservés.
 */
export function maskBankingAuditValues(values?: Record<string, any> | null): Record<string, any> {
  return sanitizeBankingLogPayload(values);
}
