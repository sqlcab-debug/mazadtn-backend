import * as crypto from 'crypto';

/**
 * Helpers d'audit ISO 27001 :
 * - calcul du hash SHA-256 sur le contenu sérialisé (intégrité non-répudiable)
 * - construction de snapshots déterministes (clés triées, valeurs normalisées)
 * - extraction IP / User-Agent depuis la requête HTTP
 */

/**
 * Sérialisation déterministe d'un objet : clés triées récursivement,
 * pour garantir un hash stable indépendant de l'ordre d'insertion.
 */
function canonicalize(value: any): any {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'object') {
    const sorted: Record<string, any> = {};
    for (const k of Object.keys(value).sort()) {
      sorted[k] = canonicalize(value[k]);
    }
    return sorted;
  }
  return value;
}

/**
 * Hash SHA-256 hex sur la sérialisation canonique de l'objet.
 * Utilisé comme `integrity_hash` dans `cancellation_requests` et `activity_logs`.
 */
export function sha256Hex(payload: any): string {
  const json = JSON.stringify(canonicalize(payload));
  return crypto.createHash('sha256').update(json, 'utf8').digest('hex');
}

/**
 * Construit un snapshot minimal d'une entité Sale.
 * On capture uniquement les champs sensibles pour l'audit (pas les blobs).
 */
export function snapshotSale(sale: any): Record<string, any> {
  if (!sale) return {};
  return {
    id: sale.id,
    title: sale.title,
    slug: sale.slug,
    status: sale.status,
    saleType: sale.saleType ?? sale.sale_type ?? null,
    sellerName: sale.sellerName ?? sale.seller_name ?? null,
    startsAt: sale.startsAt ?? sale.starts_at ?? null,
    endsAt: sale.endsAt ?? sale.ends_at ?? null,
    depositAmount: sale.depositAmount ?? sale.deposit_amount ?? null,
    createdBy: sale.createdBy ?? sale.created_by ?? null,
    createdByRole: sale.createdByRole ?? sale.created_by_role ?? null,
    bailiffOfficeId: sale.bailiffOfficeId ?? sale.bailiff_office_id ?? null,
    assignedBailiffId: sale.assignedBailiffId ?? sale.assigned_bailiff_id ?? null,
    isFeatured: sale.isFeatured ?? sale.is_featured ?? false,
    capturedAt: new Date().toISOString(),
  };
}

/**
 * Construit un snapshot minimal d'une entité Lot.
 */
export function snapshotLot(lot: any): Record<string, any> {
  if (!lot) return {};
  return {
    id: lot.id,
    saleId: lot.saleId ?? lot.sale_id ?? null,
    sellerId: lot.sellerId ?? lot.seller_id ?? null,
    title: lot.title,
    slug: lot.slug,
    status: lot.status,
    startingPrice: lot.startingPrice ?? lot.starting_price ?? null,
    currentPrice: lot.currentPrice ?? lot.current_price ?? null,
    reservePrice: lot.reservePrice ?? lot.reserve_price ?? null,
    bidCount: lot.bidCount ?? lot.bid_count ?? 0,
    startAt: lot.startAt ?? lot.start_at ?? null,
    endAt: lot.endAt ?? lot.end_at ?? null,
    capturedAt: new Date().toISOString(),
  };
}

/**
 * Extraction IP source — gère X-Forwarded-For (ALB/CloudFront).
 */
export function extractIpAddress(req: any): string | null {
  if (!req) return null;
  const xff =
    req.headers?.['x-forwarded-for'] ||
    req.headers?.['X-Forwarded-For'] ||
    null;
  if (typeof xff === 'string' && xff.length > 0) {
    // X-Forwarded-For peut contenir une liste "client, proxy1, proxy2"
    return xff.split(',')[0].trim();
  }
  return req.ip || req.connection?.remoteAddress || null;
}

/**
 * Extraction User-Agent.
 */
export function extractUserAgent(req: any): string | null {
  if (!req) return null;
  const ua = req.headers?.['user-agent'] || req.headers?.['User-Agent'] || null;
  return ua ? String(ua).slice(0, 1000) : null;
}

/**
 * Extraction Request-ID (header X-Request-ID si présent).
 */
export function extractRequestId(req: any): string | null {
  if (!req) return null;
  return (
    req.headers?.['x-request-id'] ||
    req.headers?.['X-Request-Id'] ||
    null
  );
}

/**
 * Construit l'objet contexte sécurité à enregistrer dans activity_logs
 * + retourne le hash d'intégrité de l'opération.
 */
export interface AuditContext {
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
}

export function buildAuditContext(req: any): AuditContext {
  return {
    ipAddress: extractIpAddress(req),
    userAgent: extractUserAgent(req),
    requestId: extractRequestId(req),
  };
}
