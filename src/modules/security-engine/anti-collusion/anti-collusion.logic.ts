/**
 * SPRINT 8 — Logique PURE du moteur Anti-Collusion V1 (MONITOR ONLY).
 *
 * Aucune dépendance NestJS/DB → testable sans base. Le moteur produit des SUSPICIONS
 * (jamais « fraude confirmée »). Toute décision finale appartient à l'huissier /
 * superviseur / admin. Aucun blocage, aucune suspension, aucune accusation auto.
 */

export type CollusionLevel = 'NORMAL' | 'SUSPECT' | 'HIGH_SUSPECT' | 'REVIEW_REQUIRED';

export interface CollusionRuleDef {
  code: string;
  label: string;
  weight: number;
  alertType: string;
}

/** Règles V1 (R1→R7). Poids = contribution au COLLUSION_SCORE (cap 100). */
export const COLLUSION_RULES: Record<string, CollusionRuleDef> = {
  R1: { code: 'R1_SAME_IP_MULTI_ACCOUNT', label: 'Même IP, plusieurs comptes', weight: 50, alertType: 'MULTI_ACCOUNT_SUSPECTED' },
  R2: { code: 'R2_SAME_PHONE_MULTI_ACCOUNT', label: 'Même téléphone, plusieurs comptes', weight: 50, alertType: 'MULTI_ACCOUNT_SUSPECTED' },
  R3: { code: 'R3_SIMILAR_EMAIL', label: 'Email secondaire/similaire', weight: 30, alertType: 'MULTI_ACCOUNT_SUSPECTED' },
  R4: { code: 'R4_REPEATED_SAME_SALES', label: 'Participation répétée aux mêmes ventes', weight: 25, alertType: 'COLLUSION_SUSPECTED' },
  R5: { code: 'R5_INDIRECT_SELF_BID', label: 'Self-bid indirect (comptes liés)', weight: 60, alertType: 'SELF_BID_SUSPECTED' },
  R6: { code: 'R6_CROSS_BIDDING', label: 'Enchères croisées répétitives', weight: 40, alertType: 'COLLUSION_SUSPECTED' },
  R7: { code: 'R7_PRICE_INFLATION', label: 'Hausse artificielle du prix', weight: 35, alertType: 'PRICE_INFLATION_SUSPECTED' },
};

/** Somme des poids des règles déclenchées, plafonnée à 100. Codes inconnus ignorés. */
export function computeCollusionScore(ruleKeys: string[]): number {
  let score = 0;
  for (const k of ruleKeys || []) {
    const def = COLLUSION_RULES[k];
    if (def) score += def.weight;
  }
  return Math.min(100, score);
}

/** Niveau de suspicion. JAMAIS « FRAUD_CONFIRMED ». */
export function collusionLevel(score: number): CollusionLevel {
  if (score >= 90) return 'REVIEW_REQUIRED';
  if (score >= 70) return 'HIGH_SUSPECT';
  if (score >= 40) return 'SUSPECT';
  return 'NORMAL';
}

/** Sévérité fraud_alerts dérivée du niveau. */
export function severityForLevel(level: CollusionLevel): 'low' | 'medium' | 'high' {
  if (level === 'REVIEW_REQUIRED' || level === 'HIGH_SUSPECT') return 'high';
  if (level === 'SUSPECT') return 'medium';
  return 'low';
}

/** Type d'alerte = celui de la règle de plus fort poids déclenchée (défaut COLLUSION_SUSPECTED). */
export function primaryAlertType(ruleKeys: string[]): string {
  let best: CollusionRuleDef | null = null;
  for (const k of ruleKeys || []) {
    const def = COLLUSION_RULES[k];
    if (def && (best === null || def.weight > best.weight)) best = def;
  }
  return best?.alertType || 'COLLUSION_SUSPECTED';
}

/** Clé d'idempotence (évite les doublons d'alerte pour un même sujet). */
export function collusionDedupeKey(alertType: string, subjectKey: string): string {
  return `collusion:${alertType}:${subjectKey}`;
}

export interface CollusionDecision {
  score: number;
  level: CollusionLevel;
  severity: 'low' | 'medium' | 'high';
  alertType: string;
  reviewRequired: boolean; // toujours true dès qu'une alerte est créée (>=40)
  shouldAlert: boolean; // score >= 40
  decision: 'REVIEW_REQUIRED';
}

/**
 * Décision PURE pour un faisceau de règles déclenchées. shouldAlert si score >= 40.
 * `decision` est TOUJOURS 'REVIEW_REQUIRED' (jamais bloquant, jamais FRAUD_CONFIRMED).
 */
export function decideCollusion(ruleKeys: string[]): CollusionDecision {
  const score = computeCollusionScore(ruleKeys);
  const level = collusionLevel(score);
  const shouldAlert = score >= 40;
  return {
    score,
    level,
    severity: severityForLevel(level),
    alertType: primaryAlertType(ruleKeys),
    reviewRequired: shouldAlert,
    shouldAlert,
    decision: 'REVIEW_REQUIRED',
  };
}
