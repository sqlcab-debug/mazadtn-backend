import { ClassificationMetrics } from './ml-readiness.types';

/**
 * Métriques de classification DÉTERMINISTES pour comparer baseline (Rule Engine) et
 * modèle candidat. On définit les métriques AVANT l'entraînement (pas de cherry-picking).
 * Métrique métier centrale : Precision@K (l'admin traite surtout le top-K).
 */
export interface Scored { score: number; label: 0 | 1; }

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export function confusionAt(scored: Scored[], threshold: number) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const s of scored) {
    const pred = s.score >= threshold ? 1 : 0;
    if (pred === 1 && s.label === 1) tp++;
    else if (pred === 1 && s.label === 0) fp++;
    else if (pred === 0 && s.label === 0) tn++;
    else fn++;
  }
  return { tp, fp, tn, fn };
}

export function precisionRecallF1(scored: Scored[], threshold: number) {
  const { tp, fp, fn } = confusionAt(scored, threshold);
  const precision = tp + fp === 0 ? null : tp / (tp + fp);
  const recall = tp + fn === 0 ? null : tp / (tp + fn);
  const f1 = precision == null || recall == null || precision + recall === 0 ? null : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}

/** ROC-AUC via l'estimateur de Mann–Whitney (gestion des ex æquo par rangs moyens). */
export function rocAuc(scored: Scored[]): number | null {
  const pos = scored.filter((s) => s.label === 1).length;
  const neg = scored.length - pos;
  if (pos === 0 || neg === 0) return null;
  const sorted = [...scored].sort((a, b) => a.score - b.score);
  // rangs moyens (1-based)
  const ranks = new Array(sorted.length).fill(0);
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1].score === sorted[i].score) j++;
    const avg = (i + j + 2) / 2; // moyenne des rangs 1-based [i+1 .. j+1]
    for (let k = i; k <= j; k++) ranks[k] = avg;
    i = j + 1;
  }
  let sumRankPos = 0;
  for (let k = 0; k < sorted.length; k++) if (sorted[k].label === 1) sumRankPos += ranks[k];
  return (sumRankPos - (pos * (pos + 1)) / 2) / (pos * neg);
}

/** PR-AUC (average precision) par balayage de seuils décroissants. */
export function prAuc(scored: Scored[]): number | null {
  const pos = scored.filter((s) => s.label === 1).length;
  if (pos === 0) return null;
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  let tp = 0, fp = 0, ap = 0, prevRecall = 0;
  for (let k = 0; k < sorted.length; k++) {
    if (sorted[k].label === 1) tp++; else fp++;
    const precision = tp / (tp + fp);
    const recall = tp / pos;
    ap += precision * (recall - prevRecall);
    prevRecall = recall;
  }
  return ap;
}

/** Precision@K — proportion de positifs réels parmi les K meilleurs scores. */
export function precisionAtK(scored: Scored[], k: number): number | null {
  if (k <= 0 || scored.length === 0) return null;
  const kk = Math.min(k, scored.length);
  const top = [...scored].sort((a, b) => b.score - a.score).slice(0, kk);
  const hits = top.filter((s) => s.label === 1).length;
  return hits / kk;
}

/** Score de Brier (calibration) : moyenne (score - label)². Plus bas = mieux. */
export function brier(scored: Scored[]): number | null {
  if (!scored.length) return null;
  let s = 0;
  for (const x of scored) { const p = clamp01(x.score); s += (p - x.label) ** 2; }
  return s / scored.length;
}

/** Bilan complet à un seuil et un K donnés. */
export function evaluateMetrics(scored: Scored[], threshold = 0.5, k = 10): ClassificationMetrics {
  const positives = scored.filter((s) => s.label === 1).length;
  const { precision, recall, f1 } = precisionRecallF1(scored, threshold);
  return {
    n: scored.length, positives, threshold,
    precision, recall, f1,
    rocAuc: rocAuc(scored), prAuc: prAuc(scored),
    precisionAtK: precisionAtK(scored, k), k,
    brier: brier(scored),
  };
}

/** Sélection de seuil sur la validation (maximise F1) — jamais 0.5 en dur. */
export function pickThreshold(scored: Scored[]): number {
  let best = 0.5, bestF1 = -1;
  for (let t = 0.05; t <= 0.95; t += 0.05) {
    const { f1 } = precisionRecallF1(scored, t);
    if (f1 != null && f1 > bestF1) { bestF1 = f1; best = Number(t.toFixed(2)); }
  }
  return best;
}
