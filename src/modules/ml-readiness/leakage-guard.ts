import { TemporalSnapshotRow } from './ml-readiness.types';
import { getFeature, isUsableFeature } from './feature-registry';

/**
 * Anti-fuite (leakage) — CRITIQUE. Une prédiction faite à l'instant T ne peut utiliser
 * AUCUNE information connue seulement après T (J-2, J-1, clôture, paiement, règlement).
 *
 * Trois protections :
 *  1) Feature interdite par registre (leakageRisk = FUTURE, ou PII).
 *  2) `featureAsOfMs[feature] > decisionInstantMs` → la valeur date d'après T (fuite temporelle).
 *  3) label observé AVANT ou À l'instant de décision → ce n'est pas un « futur ».
 */
export interface LeakageIssue { entityId: string; feature?: string; code: string; detail: string; }

export function checkSnapshotLeakage(row: TemporalSnapshotRow): LeakageIssue[] {
  const issues: LeakageIssue[] = [];
  for (const fname of Object.keys(row.features)) {
    const def = getFeature(fname);
    if (!def) { issues.push({ entityId: row.entityId, feature: fname, code: 'UNKNOWN_FEATURE', detail: `feature hors registre: ${fname}` }); continue; }
    if (!isUsableFeature(fname)) {
      issues.push({ entityId: row.entityId, feature: fname, code: def.piiRisk ? 'PII_FEATURE' : 'FUTURE_FEATURE', detail: `feature interdite (${def.leakageRisk}${def.piiRisk ? '/PII' : ''}): ${fname}` });
      continue;
    }
    const asOf = row.featureAsOfMs?.[fname];
    if (asOf != null && asOf > row.decisionInstantMs) {
      issues.push({ entityId: row.entityId, feature: fname, code: 'TEMPORAL_LEAKAGE', detail: `feature ${fname} datée après T (${asOf} > ${row.decisionInstantMs})` });
    }
  }
  // Le label doit correspondre à un événement POSTÉRIEUR à T.
  if (row.label != null && row.auctionEndMs != null && row.auctionEndMs <= row.decisionInstantMs) {
    issues.push({ entityId: row.entityId, code: 'LABEL_NOT_FUTURE', detail: `clôture (${row.auctionEndMs}) <= instant de décision (${row.decisionInstantMs})` });
  }
  return issues;
}

export interface DatasetLeakageReport { passed: boolean; issues: LeakageIssue[]; details: string[]; }

/** Valide un dataset temporel complet. FAIL si la moindre fuite est détectée. */
export function validateDatasetLeakage(rows: TemporalSnapshotRow[]): DatasetLeakageReport {
  const issues: LeakageIssue[] = [];
  for (const r of rows) issues.push(...checkSnapshotLeakage(r));
  const byCode = new Map<string, number>();
  for (const i of issues) byCode.set(i.code, (byCode.get(i.code) || 0) + 1);
  const details = [...byCode.entries()].map(([c, n]) => `${c}: ${n}`);
  return { passed: issues.length === 0, issues, details };
}
