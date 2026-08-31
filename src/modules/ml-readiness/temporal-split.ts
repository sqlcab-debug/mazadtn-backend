import { DatasetRow } from './ml-readiness.types';

/**
 * Split TEMPOREL (jamais un random split naïf) — évite la contamination temporelle et
 * la fuite d'entité (une même entité ne doit pas être à la fois en train et en test).
 *
 * Stratégie :
 *  1) Grouper par entityId ; l'instant représentatif d'une entité = MIN(decisionInstant).
 *  2) Trier les entités par instant croissant.
 *  3) Découper par quantiles temporels : train (ancien) < validation < test (récent).
 *  Ainsi : max(train.dates) <= min(validation.dates) <= min(test.dates), et aucune
 *  entité ne traverse deux splits (anti entity-leakage).
 */
export interface TemporalSplit {
  train: DatasetRow[];
  validation: DatasetRow[];
  test: DatasetRow[];
  bounds: { trainMax: number | null; valMin: number | null; valMax: number | null; testMin: number | null };
  entityLeakage: boolean; // true = une entité présente dans >1 split (ne doit jamais arriver)
}

export function temporalSplit(rows: DatasetRow[], ratios: { train: number; validation: number } = { train: 0.6, validation: 0.2 }): TemporalSplit {
  // Instant représentatif par entité.
  const byEntity = new Map<string, number>();
  for (const r of rows) {
    const cur = byEntity.get(r.entityId);
    if (cur == null || r.decisionInstantMs < cur) byEntity.set(r.entityId, r.decisionInstantMs);
  }
  const entities = [...byEntity.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  const nE = entities.length;
  const trainEnd = Math.floor(nE * ratios.train);
  const valEnd = Math.floor(nE * (ratios.train + ratios.validation));
  const split = new Map<string, 'train' | 'validation' | 'test'>();
  entities.forEach(([id], idx) => {
    split.set(id, idx < trainEnd ? 'train' : idx < valEnd ? 'validation' : 'test');
  });
  const train: DatasetRow[] = [], validation: DatasetRow[] = [], test: DatasetRow[] = [];
  for (const r of rows) {
    const s = split.get(r.entityId)!;
    (s === 'train' ? train : s === 'validation' ? validation : test).push(r);
  }
  const maxOf = (a: DatasetRow[]) => a.length ? Math.max(...a.map((r) => r.decisionInstantMs)) : null;
  const minOf = (a: DatasetRow[]) => a.length ? Math.min(...a.map((r) => r.decisionInstantMs)) : null;
  // Détection d'entity leakage (par sécurité — impossible par construction).
  const seen = new Map<string, Set<string>>();
  for (const [bucket, arr] of [['train', train], ['validation', validation], ['test', test]] as const) {
    for (const r of arr) { if (!seen.has(r.entityId)) seen.set(r.entityId, new Set()); seen.get(r.entityId)!.add(bucket); }
  }
  const entityLeakage = [...seen.values()].some((s) => s.size > 1);
  return {
    train, validation, test,
    bounds: { trainMax: maxOf(train), valMin: minOf(validation), valMax: maxOf(validation), testMin: minOf(test) },
    entityLeakage,
  };
}

/** Vérifie l'ordre temporel strict train < validation < test (bornes). */
export function splitIsTemporallyOrdered(s: TemporalSplit): boolean {
  const { trainMax, valMin, valMax, testMin } = s.bounds;
  if (trainMax != null && valMin != null && trainMax > valMin) return false;
  if (valMax != null && testMin != null && valMax > testMin) return false;
  return !s.entityLeakage;
}
