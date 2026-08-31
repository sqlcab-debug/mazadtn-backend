import { DatasetRow } from './ml-readiness.types';

/**
 * Rapport de DRIFT simple (offline) : compare la distribution de deux périodes (ancienne vs
 * récente) sur la moyenne des features, le taux de label et le mix de catégories. Pas de
 * système sophistiqué — un signal déterministe de dérive pour le monitoring futur (SHADOW).
 */
export interface DriftReport {
  featureMeanDelta: Record<string, number>;  // |moyenne récente - ancienne| normalisée
  labelRateDelta: number | null;
  categoryMixDelta: number | null;           // L1 des différences de proportions
  maxFeatureDelta: number;
  drifted: boolean;                          // heuristique : un delta dépasse le seuil
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function computeDrift(older: DatasetRow[], recent: DatasetRow[], featureNames: string[], threshold = 0.25): DriftReport {
  const featureMeanDelta: Record<string, number> = {};
  let maxFeatureDelta = 0;
  featureNames.forEach((name, j) => {
    const a = mean(older.map((r) => r.x[j]));
    const b = mean(recent.map((r) => r.x[j]));
    const scale = Math.max(1, Math.abs(a), Math.abs(b));
    const d = Math.abs(b - a) / scale;
    featureMeanDelta[name] = Number(d.toFixed(4));
    if (d > maxFeatureDelta) maxFeatureDelta = d;
  });
  const lr = (rows: DatasetRow[]) => (rows.length ? rows.filter((r) => r.y === 1).length / rows.length : null);
  const la = lr(older), lb = lr(recent);
  const labelRateDelta = la == null || lb == null ? null : Number(Math.abs(lb - la).toFixed(4));

  const mix = (rows: DatasetRow[]) => {
    const m = new Map<string, number>();
    for (const r of rows) { const c = r.category || 'UNKNOWN'; m.set(c, (m.get(c) || 0) + 1); }
    const n = rows.length || 1;
    for (const k of m.keys()) m.set(k, m.get(k)! / n);
    return m;
  };
  const ma = mix(older), mb = mix(recent);
  const cats = new Set([...ma.keys(), ...mb.keys()]);
  let l1 = 0; for (const c of cats) l1 += Math.abs((ma.get(c) || 0) - (mb.get(c) || 0));
  const categoryMixDelta = older.length && recent.length ? Number((l1 / 2).toFixed(4)) : null;

  const drifted = maxFeatureDelta > threshold || (labelRateDelta != null && labelRateDelta > threshold) || (categoryMixDelta != null && categoryMixDelta > threshold);
  return { featureMeanDelta, labelRateDelta, categoryMixDelta, maxFeatureDelta: Number(maxFeatureDelta.toFixed(4)), drifted };
}
