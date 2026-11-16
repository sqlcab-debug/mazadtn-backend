/**
 * Politique de RÉTENTION + estimation de STOCKAGE (§30/§31). Hypothèses EXPLICITES —
 * aucun volume MazadTN réel inventé. Ne pas supprimer prématurément les données nécessaires
 * aux futurs backtests.
 */
export interface RetentionPolicy {
  keepActiveSalesForeverUntilOutcome: boolean;
  keepDays: number;              // rétention des snapshots après clôture de la vente
  neverDeleteOutcomes: boolean;
}
export const DEFAULT_RETENTION: RetentionPolicy = {
  keepActiveSalesForeverUntilOutcome: true,
  keepDays: 730,                 // 24 mois : couvre plusieurs cycles de backtest
  neverDeleteOutcomes: true,
};

/** Estimation de stockage à partir d'HYPOTHÈSES fournies par l'appelant (pas de vrai volume). */
export interface StorageAssumptions {
  activeLots: number;            // hypothèse
  snapshotsPerLotPerDay: number; // ex. 48 pour 30 min
  bytesPerRow: number;           // ex. ~300 o
}
export function estimateStorage(a: StorageAssumptions) {
  const perDay = a.activeLots * a.snapshotsPerLotPerDay;
  const perMonth = perDay * 30;
  const perYear = perDay * 365;
  const bytesYear = perYear * a.bytesPerRow;
  return {
    assumptions: a,
    snapshotsPerDay: perDay,
    rowsPerMonth: perMonth,
    rowsPerYear: perYear,
    approxBytesPerYear: bytesYear,
    approxMbPerYear: Number((bytesYear / (1024 * 1024)).toFixed(1)),
    note: 'Hypothèses explicites — remplacer par les volumes réels une fois la collecte lancée.',
  };
}
