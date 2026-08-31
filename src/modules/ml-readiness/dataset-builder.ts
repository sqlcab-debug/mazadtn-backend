import { createHash } from 'crypto';
import { Dataset, DatasetRow, TemporalSnapshotRow } from './ml-readiness.types';
import { getFeatureSet, validateFeatureSet } from './feature-registry';
import { validateDatasetLeakage } from './leakage-guard';

/**
 * Dataset builder DÉTERMINISTE : mêmes snapshots + même FeatureSet + même label →
 * même dataset et même fingerprint (sha256). Rejette tout dataset avec fuite.
 *
 * Encodage des features en nombres (ordre = featureSet.featureNames) :
 *  - null → 0 avec drapeau de manquant implicite (missingness mesurée par ailleurs).
 *  - boolean → 0/1.
 */
export interface BuildOptions { featureVersion: string; labelName: string; dropUnlabeled?: boolean; }

function toNum(v: number | boolean | null | undefined): number {
  if (v === true) return 1;
  if (v === false) return 0;
  if (v == null || Number.isNaN(v as number)) return 0;
  return v as number;
}

export class DatasetLeakageError extends Error {
  constructor(public readonly details: string[]) { super(`Dataset invalide (fuite détectée): ${details.join(', ')}`); this.name = 'DatasetLeakageError'; }
}

export function buildDataset(snapshots: TemporalSnapshotRow[], opts: BuildOptions): Dataset {
  const fs = getFeatureSet(opts.featureVersion);
  const v = validateFeatureSet(fs.featureNames);
  if (!v.valid) throw new Error(`FeatureSet ${opts.featureVersion} invalide: unknown=[${v.unknown}] forbidden=[${v.forbidden.map((f) => f.name)}]`);

  // Anti-leakage AVANT toute construction.
  const leak = validateDatasetLeakage(snapshots);
  if (!leak.passed) throw new DatasetLeakageError(leak.details);

  const usable = snapshots.filter((s) => (opts.dropUnlabeled ?? true) ? s.label != null : true);
  const rows: DatasetRow[] = usable
    .filter((s) => s.label != null)
    .map((s) => ({
      entityId: s.entityId,
      decisionInstantMs: s.decisionInstantMs,
      x: fs.featureNames.map((name) => toNum(s.features[name])),
      y: s.label as 0 | 1,
      category: s.category ?? null,
    }))
    // Ordre stable (déterminisme) : par instant puis entityId puis label.
    .sort((a, b) => a.decisionInstantMs - b.decisionInstantMs || (a.entityId < b.entityId ? -1 : a.entityId > b.entityId ? 1 : 0) || a.y - b.y);

  const positives = rows.filter((r) => r.y === 1).length;
  const dates = rows.map((r) => r.decisionInstantMs);
  const dateRangeMs = dates.length ? { min: Math.min(...dates), max: Math.max(...dates) } : null;
  const fingerprint = computeFingerprint(fs.version, opts.labelName, fs.featureNames, rows);
  return {
    featureVersion: fs.version, featureNames: fs.featureNames, labelName: opts.labelName,
    rows, rowCount: rows.length, positives, negatives: rows.length - positives, dateRangeMs, fingerprint,
  };
}

/** Fingerprint canonique et STABLE (indépendant de l'ordre d'insertion). */
export function computeFingerprint(featureVersion: string, labelName: string, featureNames: string[], rows: DatasetRow[]): string {
  const canonicalRows = rows
    .map((r) => `${r.entityId}|${r.decisionInstantMs}|${r.x.join(',')}|${r.y}`)
    .sort();
  const payload = JSON.stringify({ featureVersion, labelName, featureNames, n: rows.length, rows: canonicalRows });
  return createHash('sha256').update(payload).digest('hex');
}
