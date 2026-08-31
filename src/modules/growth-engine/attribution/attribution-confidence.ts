/**
 * Phase 0.5 — Score de confiance d'attribution, DÉTERMINISTE et EXPLICABLE.
 *
 * Fonction PURE, SANS LLM, SANS I/O. `UNKNOWN` est un état VALIDE : l'absence de
 * données ne doit JAMAIS être transformée en confiance faible artificiellement précise.
 */

export type AttributionGrade = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';

export interface ConfidenceInput {
  hasVisitorId: boolean;
  hasSessionId: boolean;
  hasUtm: boolean;
  hasReferrer: boolean;
  hasIdentityLink: boolean;
  /** Âge du touchpoint le plus pertinent, en heures (null si inconnu). */
  touchAgeHours: number | null;
  /** Le touch et la conversion partagent le même visitor_id/session (cohérence). */
  coherentWithConversion: boolean;
}

export interface ConfidenceResult {
  grade: AttributionGrade;
  score: number; // 0..100 (0 = UNKNOWN)
  reasons: string[];
  isAttributable: boolean;
}

/**
 * Règles :
 *  - Sans visitor_id ET sans aucun signal (utm/referrer) → UNKNOWN (score 0).
 *  - Sinon score = somme pondérée des facteurs présents, borné 0..100.
 *  - Grade : ≥70 HIGH · ≥40 MEDIUM · >0 LOW · =0 UNKNOWN.
 */
export function computeAttributionConfidence(
  input: ConfidenceInput,
): ConfidenceResult {
  const reasons: string[] = [];

  // Cas UNKNOWN franc : aucune base d'identification ni signal d'origine.
  if (!input.hasVisitorId && !input.hasUtm && !input.hasReferrer) {
    return {
      grade: 'UNKNOWN',
      score: 0,
      reasons: ['aucun identifiant visiteur ni signal d\'origine (utm/referrer)'],
      isAttributable: false,
    };
  }

  let score = 0;
  if (input.hasVisitorId) {
    score += 20;
    reasons.push('visitor_id présent (+20)');
  }
  if (input.hasSessionId) {
    score += 10;
    reasons.push('session_id présent (+10)');
  }
  if (input.hasUtm) {
    score += 25;
    reasons.push('UTM présents (+25)');
  }
  if (input.hasReferrer) {
    score += 10;
    reasons.push('referrer présent (+10)');
  }
  if (input.hasIdentityLink) {
    score += 20;
    reasons.push('lien identité visiteur↔user (+20)');
  }
  if (input.coherentWithConversion) {
    score += 10;
    reasons.push('cohérence touch↔conversion (+10)');
  }

  // Fraîcheur : pénalité douce si le touch est ancien.
  if (input.touchAgeHours != null) {
    if (input.touchAgeHours <= 24) {
      score += 5;
      reasons.push('touch récent ≤24h (+5)');
    } else if (input.touchAgeHours > 24 * 30) {
      score -= 10;
      reasons.push('touch ancien >30j (-10)');
    }
  }

  score = Math.max(0, Math.min(100, score));

  let grade: AttributionGrade;
  if (score === 0) grade = 'UNKNOWN';
  else if (score >= 70) grade = 'HIGH';
  else if (score >= 40) grade = 'MEDIUM';
  else grade = 'LOW';

  return {
    grade,
    score,
    reasons,
    isAttributable: grade !== 'UNKNOWN',
  };
}
