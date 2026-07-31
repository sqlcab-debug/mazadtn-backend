/**
 * Fix « lot adjugé + minuteur actif » — synchro de `lots.ends_at` à la clôture.
 *
 * Cause : `autoCloseSales` adjuge les lots quand la VENTE se termine
 * (`sales.ends_at <= NOW()`), sans aligner `lots.ends_at`. Si un lot a une
 * `ends_at` divergente (future), l'UI affiche « adjugé » + un compte à rebours
 * qui tourne (cf. P1-34 — architecture duale sale/lot sans synchro).
 *
 * Correctif backend (GATÉ par `LOT_CLOSE_SYNC_ENDS_AT`, OFF par défaut) : au
 * moment de la clôture, aligner `lots.ends_at` sur la `ends_at` de sa vente
 * (la date réelle de clôture). Le garde-fou frontend reste la correction
 * principale du symptôme ; ceci empêche la divergence de DONNÉE de réapparaître.
 *
 * Extrait pour test sans base réelle.
 */
export type ClosableLotStatus = 'sold' | 'unsold';

/**
 * Construit l'UPDATE de clôture d'un lot. `$1` = tableau d'IDs (uuid[]).
 * - syncEndsAt=false : comportement actuel (statut + updated_at).
 * - syncEndsAt=true  : aligne aussi `ends_at` sur `sales.ends_at` (jointure).
 * `targetStatus` est un littéral fixe (pas d'entrée utilisateur).
 */
export function lotCloseUpdateSql(
  targetStatus: ClosableLotStatus,
  syncEndsAt: boolean,
): string {
  if (syncEndsAt) {
    return `UPDATE mazadtn.lots l
            SET status = '${targetStatus}', ends_at = s.ends_at, updated_at = NOW()
            FROM mazadtn.sales s
            WHERE l.sale_id = s.id
              AND l.id = ANY($1::uuid[])`;
  }
  return `UPDATE mazadtn.lots
          SET status = '${targetStatus}', updated_at = NOW()
          WHERE id = ANY($1::uuid[])`;
}

/** Lit le flag (OFF par défaut). */
export function lotCloseSyncEndsAtEnabled(): boolean {
  return (process.env.LOT_CLOSE_SYNC_ENDS_AT || 'false').toLowerCase() === 'true';
}

/**
 * F0.8J — Extrait les ids de ventes clôturées depuis le résultat de
 * `DataSource.query('UPDATE mazadtn.sales ... RETURNING id')`.
 *
 * ⚠ Subtilité corrigée : pour un `UPDATE ... RETURNING`, `DataSource.query()`
 * renvoie un TUPLE `[rows, affectedCount]` (et NON le tableau de lignes comme
 * pour un SELECT). Sans ce démêlage :
 *   • `result.length` vaut toujours 2 (longueur du tuple) ;
 *   • `result.map(r => r.id)` donne `[undefined, undefined]`.
 * D'où les logs « 2 vente(s) clôturée(s) :  ,  » et l'absence totale de
 * traitement des lots (aucun settlement créé par le cron).
 *
 * Cette fonction renvoie les ids valides (chaînes non vides), quel que soit le
 * format retourné (tuple `[rows, n]` ou tableau de lignes brut).
 */
export function extractClosedSaleIds(queryResult: any): string[] {
  const rows: any[] = Array.isArray(queryResult?.[0])
    ? queryResult[0]
    : Array.isArray(queryResult)
      ? queryResult
      : [];
  return rows
    .map((r: any) => r?.id)
    .filter((id: any): id is string => typeof id === 'string' && id.length > 0);
}
