import { DecisionInputs, Grade } from './decision.types';
/**
 * Confiance de décision DÉTERMINISTE. UNKNOWN si aucune donnée exploitable.
 * Faible échantillon / données périmées → dégradation. Jamais de fausse précision.
 */
export interface ConfidenceResult { grade: Grade; score: number; reasons: string[]; }

export function computeConfidence(i: DecisionInputs): ConfidenceResult {
  const reasons: string[] = [];
  if (i.sampleSize <= 0 && i.lotViews == null && i.registrations == null) {
    return { grade: 'UNKNOWN', score: 0, reasons: ['aucune donnée'] };
  }
  let score = 0;
  if (i.lotViews != null) { score += 20; reasons.push('trafic disponible (+20)'); }
  if (i.registrations != null) { score += 15; reasons.push('inscriptions disponibles (+15)'); }
  if (i.trackingReady) { score += 15; reasons.push('tracking prêt (+15)'); }
  if (i.attributionConfidence === 'HIGH') { score += 20; reasons.push('attribution HIGH (+20)'); }
  else if (i.attributionConfidence === 'MEDIUM') { score += 10; reasons.push('attribution MEDIUM (+10)'); }
  // Fraîcheur
  if (i.analyticsFreshness === 'REALTIME' || i.analyticsFreshness === 'LT_5MIN') { score += 15; reasons.push('données fraîches (+15)'); }
  else if (i.analyticsFreshness === 'STALE') { score -= 15; reasons.push('données périmées (-15)'); }
  // Taille d'échantillon
  if (i.sampleSize >= 100) { score += 15; reasons.push('échantillon suffisant (+15)'); }
  else if (i.sampleSize < 10) { score -= 20; reasons.push('échantillon très faible (-20)'); }
  score = Math.max(0, Math.min(100, score));
  const grade: Grade = score === 0 ? 'UNKNOWN' : score >= 70 ? 'HIGH' : score >= 40 ? 'MEDIUM' : 'LOW';
  return { grade, score, reasons };
}
