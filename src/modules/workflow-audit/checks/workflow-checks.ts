import { SOLD_WITHOUT_PAYMENT_GRACE_MINUTES } from '../workflow-audit.constants';

/**
 * Registre des CHECKS d'audit (Sprint V2). Chaque check est :
 *  - READ-ONLY (SELECT uniquement, aucun UPDATE/DELETE) ;
 *  - déterministe ; retourne 0..n lignes → findings ;
 *  - borné (LIMIT + filtre saleId optionnel).
 * Le cast `l.id::text = p.lot_id` est OBLIGATOIRE (payments.lot_id est du varchar).
 * `isReserveMet` reproduit fidèlement `common/reserve.util.ts` en SQL (réserve>0 ∧ prix<réserve ⇒ NON atteinte).
 */
export interface CheckContext {
  saleId?: string | null;
  limit: number;
}
export interface RawFinding {
  entityId: string;
  saleId: string | null;
  currentState: Record<string, any>;
  expectedState: Record<string, any>;
  explanation: string;
}
export interface WorkflowAuditCheck {
  code: string;
  /** Construit la requête SELECT read-only (params positionnels). */
  build(ctx: CheckContext): { sql: string; params: any[] };
  /** Mappe une ligne SQL en finding brut. */
  map(row: any): RawFinding;
}

const saleFilter = (col: string, ctx: CheckContext, params: any[]): string => {
  if (!ctx.saleId) return '';
  params.push(ctx.saleId);
  return ` AND ${col} = $${params.length}`;
};

export const WORKFLOW_CHECKS: WorkflowAuditCheck[] = [
  {
    code: 'R-A1',
    build(ctx) {
      const params: any[] = [];
      const sql = `
        SELECT l.id AS entity_id, l.sale_id, l.status AS lot_status, s.status AS sale_status
        FROM mazadtn.lots l JOIN mazadtn.sales s ON s.id = l.sale_id
        WHERE l.deleted_at IS NULL
          AND LOWER(COALESCE(l.status,'')) IN ('active','upcoming')
          AND LOWER(COALESCE(s.status,'')) IN ('closed','cancelled')
          ${saleFilter('l.sale_id', ctx, params)}
        ORDER BY l.updated_at DESC LIMIT ${ctx.limit}`;
      return { sql, params };
    },
    map: (r) => ({
      entityId: String(r.entity_id), saleId: r.sale_id ? String(r.sale_id) : null,
      currentState: { lot_status: r.lot_status, sale_status: r.sale_status },
      expectedState: { rule: 'lot ⊆ statut vente : un lot ne peut être active/upcoming si la vente est closed/cancelled' },
      explanation: `Lot ${r.entity_id} est '${r.lot_status}' alors que sa vente ${r.sale_id} est '${r.sale_status}'.`,
    }),
  },
  {
    code: 'R-A2',
    build(ctx) {
      const params: any[] = [];
      const sql = `
        SELECT l.id AS entity_id, l.sale_id, l.current_price, l.reserve_price
        FROM mazadtn.lots l
        WHERE l.deleted_at IS NULL AND LOWER(COALESCE(l.status,''))='sold'
          AND l.reserve_price IS NOT NULL AND l.reserve_price::numeric > 0
          AND (l.current_price IS NULL OR l.current_price::numeric < l.reserve_price::numeric)
          ${saleFilter('l.sale_id', ctx, params)}
        ORDER BY l.updated_at DESC LIMIT ${ctx.limit}`;
      return { sql, params };
    },
    map: (r) => ({
      entityId: String(r.entity_id), saleId: r.sale_id ? String(r.sale_id) : null,
      currentState: { status: 'sold', current_price: r.current_price, reserve_price: r.reserve_price },
      expectedState: { rule: 'sold ⟹ isReserveMet : la meilleure offre doit atteindre le prix de réserve' },
      explanation: `Lot ${r.entity_id} adjugé (sold) avec offre ${r.current_price} < réserve ${r.reserve_price}. Revue humaine (impact financier/juridique).`,
    }),
  },
  {
    code: 'R-A3',
    build(ctx) {
      const params: any[] = [];
      const sql = `
        SELECT s.id AS entity_id, s.status
        FROM mazadtn.sales s
        WHERE s.deleted_at IS NULL AND LOWER(COALESCE(s.status,''))='active'
          AND NOT EXISTS (SELECT 1 FROM mazadtn.lots l WHERE l.sale_id = s.id AND l.deleted_at IS NULL)
          ${saleFilter('s.id', ctx, params)}
        ORDER BY s.updated_at DESC LIMIT ${ctx.limit}`;
      return { sql, params };
    },
    map: (r) => ({
      entityId: String(r.entity_id), saleId: String(r.entity_id),
      currentState: { status: r.status, lots: 0 },
      expectedState: { rule: 'une vente active possède au moins un lot' },
      explanation: `Vente ${r.entity_id} est 'active' sans aucun lot non supprimé.`,
    }),
  },
  {
    code: 'R-A6',
    build(ctx) {
      const params: any[] = [];
      const sql = `
        SELECT s.id AS entity_id, s.status, s.deleted_at
        FROM mazadtn.sales s
        WHERE s.deleted_at IS NOT NULL
          AND LOWER(COALESCE(s.status,'')) IN ('active','upcoming','published')
          ${saleFilter('s.id', ctx, params)}
        ORDER BY s.deleted_at DESC LIMIT ${ctx.limit}`;
      return { sql, params };
    },
    map: (r) => ({
      entityId: String(r.entity_id), saleId: String(r.entity_id),
      currentState: { status: r.status, deleted_at: r.deleted_at },
      expectedState: { rule: 'une vente publique n\'est pas soft-deleted' },
      explanation: `Vente ${r.entity_id} est publique ('${r.status}') mais supprimée (deleted_at=${r.deleted_at}).`,
    }),
  },
  {
    code: 'R-A7',
    build(ctx) {
      const params: any[] = [];
      const sql = `
        SELECT s.id AS entity_id, s.status, s.title
        FROM mazadtn.sales s
        WHERE s.deleted_at IS NULL
          AND s.created_by IS NULL
          -- Seules les ventes ACTIVES ou EN PRÉPARATION sont concernées (les statuts
          -- terminaux closed/cancelled/… sont historiques → non signalés).
          AND LOWER(COALESCE(s.status,'')) IN ('active','preparation')
          ${saleFilter('s.id', ctx, params)}
        ORDER BY s.updated_at DESC LIMIT ${ctx.limit}`;
      return { sql, params };
    },
    map: (r) => ({
      entityId: String(r.entity_id), saleId: String(r.entity_id),
      currentState: { status: r.status, created_by: null, title: r.title },
      expectedState: { rule: 'toute vente a un responsable (sales.created_by non nul)' },
      explanation: `Vente « ${r.title || r.entity_id} »${r.status ? ` (${r.status})` : ''} sans responsable (created_by manquant) — traçabilité incomplète. Assigner un responsable.`,
    }),
  },
  {
    code: 'R-B3',
    build(ctx) {
      const params: any[] = [];
      const sql = `
        SELECT s.id AS entity_id, s.status
        FROM mazadtn.sales s
        WHERE s.deleted_at IS NULL AND LOWER(COALESCE(s.status,''))='legal_review'
          AND NOT EXISTS (
            SELECT 1 FROM mazadtn.legal_reviews r
            WHERE r.sale_id = s.id AND r.status NOT IN ('published','rejected'))
          ${saleFilter('s.id', ctx, params)}
        ORDER BY s.updated_at DESC LIMIT ${ctx.limit}`;
      return { sql, params };
    },
    map: (r) => ({
      entityId: String(r.entity_id), saleId: String(r.entity_id),
      currentState: { status: 'legal_review', active_review: null },
      expectedState: { rule: 'une vente en legal_review a une révision juridique active' },
      explanation: `Vente ${r.entity_id} est en 'legal_review' sans révision juridique active (orpheline).`,
    }),
  },
  {
    code: 'R-B5',
    build(ctx) {
      const params: any[] = [];
      const sql = `
        SELECT r.id AS entity_id, r.sale_id, r.bailiff_id, s.created_by
        FROM mazadtn.legal_reviews r JOIN mazadtn.sales s ON s.id = r.sale_id
        WHERE r.bailiff_id IS NOT NULL AND r.bailiff_id = s.created_by
          ${saleFilter('r.sale_id', ctx, params)}
        ORDER BY r.created_at DESC LIMIT ${ctx.limit}`;
      return { sql, params };
    },
    map: (r) => ({
      entityId: String(r.entity_id), saleId: r.sale_id ? String(r.sale_id) : null,
      currentState: { bailiff_id: r.bailiff_id, created_by: r.created_by },
      expectedState: { rule: 'validateur ≠ créateur : bailiff_id != sales.created_by' },
      explanation: `Conflit d'intérêt : l'huissier ${r.bailiff_id} valide la vente ${r.sale_id} qu'il a lui-même créée.`,
    }),
  },
  {
    code: 'R-C1',
    build(ctx) {
      const params: any[] = [];
      const sql = `
        SELECT l.id AS entity_id, l.sale_id, l.updated_at
        FROM mazadtn.lots l
        WHERE l.deleted_at IS NULL AND LOWER(COALESCE(l.status,''))='sold'
          AND l.updated_at < NOW() - INTERVAL '${SOLD_WITHOUT_PAYMENT_GRACE_MINUTES} minutes'
          AND NOT EXISTS (SELECT 1 FROM mazadtn.payments p WHERE p.lot_id = l.id::text)
          ${saleFilter('l.sale_id', ctx, params)}
        ORDER BY l.updated_at DESC LIMIT ${ctx.limit}`;
      return { sql, params };
    },
    map: (r) => ({
      entityId: String(r.entity_id), saleId: r.sale_id ? String(r.sale_id) : null,
      currentState: { status: 'sold', payment_rows: 0 },
      expectedState: { rule: 'adjudication ⟹ une ligne payments existe (créée par createFromLot / reconcile)' },
      explanation: `Lot ${r.entity_id} adjugé (sold) depuis > ${SOLD_WITHOUT_PAYMENT_GRACE_MINUTES} min sans aucune ligne de paiement (le filet reconcile a échoué ?).`,
    }),
  },
  {
    code: 'R-C2',
    build(ctx) {
      const params: any[] = [];
      const sql = `
        SELECT p.id AS entity_id, l.sale_id, p.lot_id, p.status AS pay_status, l.status AS lot_status
        FROM mazadtn.payments p JOIN mazadtn.lots l ON l.id::text = p.lot_id
        WHERE p.status IN ('pending','overdue') AND LOWER(COALESCE(l.status,'')) <> 'sold'
          ${saleFilter('l.sale_id', ctx, params)}
        ORDER BY p.created_at DESC LIMIT ${ctx.limit}`;
      return { sql, params };
    },
    map: (r) => ({
      entityId: String(r.entity_id), saleId: r.sale_id ? String(r.sale_id) : null,
      currentState: { payment_status: r.pay_status, lot_status: r.lot_status },
      expectedState: { rule: 'un paiement pending/overdue correspond à un lot sold' },
      explanation: `Paiement ${r.entity_id} (${r.pay_status}) rattaché au lot ${r.lot_id} dont le statut est '${r.lot_status}' (≠ sold).`,
    }),
  },
  {
    code: 'R-C3',
    build(ctx) {
      const params: any[] = [];
      const sql = `
        SELECT p.id AS entity_id, l.sale_id, p.lot_id, p.status AS pay_status, p.delivery_status
        FROM mazadtn.payments p LEFT JOIN mazadtn.lots l ON l.id::text = p.lot_id
        WHERE p.delivery_status = 'delivered' AND COALESCE(p.status,'') <> 'paid'
          ${saleFilter('l.sale_id', ctx, params)}
        ORDER BY p.created_at DESC LIMIT ${ctx.limit}`;
      return { sql, params };
    },
    map: (r) => ({
      entityId: String(r.entity_id), saleId: r.sale_id ? String(r.sale_id) : null,
      currentState: { delivery_status: 'delivered', payment_status: r.pay_status },
      expectedState: { rule: 'remise ⟹ paid : une livraison delivered exige payment.status=paid' },
      explanation: `Remise du paiement ${r.entity_id} marquée 'delivered' alors que le paiement est '${r.pay_status}' (≠ paid). Revue humaine (impact financier/juridique).`,
    }),
  },
];
