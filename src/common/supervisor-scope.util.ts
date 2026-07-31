import { DataSource } from 'typeorm';

/**
 * Le flag `BAILIFF_SUPERVISOR_LINK_ENABLED` (env, OFF par défaut) inclut aussi les ventes
 * créées DIRECTEMENT dans `sales` par un vendeur/huissier rattaché à ce superviseur
 * (via supervisor_sellers), au-delà du chemin seller_sales. Lu ici pour garder un périmètre
 * IDENTIQUE partout (liste, dashboard, file d'attente, détail).
 */
function bailiffLinkEnabled(): boolean {
  return (
    (process.env.BAILIFF_SUPERVISOR_LINK_ENABLED || 'false').toLowerCase() === 'true'
  );
}

/**
 * Périmètre d'un superviseur — IDs des ventes qu'il a le droit de voir/gérer :
 *   • ventes qu'il a créées lui-même (`sales.created_by = lui`) ;
 *   • ventes de ses vendeurs assignés (`supervisor_sellers → sellers → seller_sales.real_sale_id`) ;
 *   • [si flag ON] ventes créées directement par un vendeur assigné.
 *
 * SOURCE UNIQUE DE VÉRITÉ du périmètre superviseur. Ne lève jamais (retourne [] en cas d'erreur).
 * Un tableau vide signifie « aucune vente » → l'appelant DOIT renvoyer un résultat vide
 * (ne jamais retomber sur une vue globale).
 */
export async function supervisorSaleIds(
  ds: DataSource,
  supervisorUserId: string | null | undefined,
): Promise<string[]> {
  if (!supervisorUserId) return [];
  const bailiffUnion = bailiffLinkEnabled()
    ? `
       UNION
       SELECT s.id AS sale_id
       FROM mazadtn.sales s
       JOIN mazadtn.sellers sel2 ON sel2.user_id = s.created_by
       JOIN mazadtn.supervisor_sellers ss2 ON ss2.seller_id = sel2.id
       WHERE ss2.supervisor_user_id = $1`
    : '';
  try {
    const rows = await ds.query(
      `SELECT DISTINCT ssal.real_sale_id AS sale_id
         FROM mazadtn.supervisor_sellers ss
         JOIN mazadtn.sellers sel ON sel.id = ss.seller_id
         JOIN mazadtn.seller_sales ssal ON ssal.seller_user_id = sel.user_id
         WHERE ss.supervisor_user_id = $1
           AND ssal.real_sale_id IS NOT NULL
       UNION
       SELECT id AS sale_id
       FROM mazadtn.sales
       WHERE created_by = $1${bailiffUnion}`,
      [supervisorUserId],
    );
    return (rows || []).map((r: any) => String(r.sale_id));
  } catch {
    return [];
  }
}
