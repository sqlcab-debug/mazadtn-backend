/**
 * BANKING CONFIGURATION CENTER — Générateur de référence de virement.
 * PUR, déterministe, testable. Aucune donnée personnelle sensible (jamais e-mail/nom complet).
 */
export interface ReferenceContext {
  saleNumber?: string | number | null;
  lotNumber?: string | number | null;
  lotId?: string | null;
  buyerId?: string | null;
  winnerId?: string | null;
  paymentId?: string | null;
  settlementId?: string | null;
  year?: number | null;
}

export const ALLOWED_REFERENCE_VARIABLES = [
  'SaleNumber', 'LotNumber', 'LotId', 'BuyerId', 'WinnerId', 'PaymentId', 'SettlementId', 'Year',
] as const;

const VAR_RE = /\{([A-Za-z]+)\}/g;
const MAX_LEN = 35; // compatible virements (référence courte)

/** Nettoie un fragment : majuscules, caractères sûrs uniquement [A-Z0-9-], pas d'espace. */
function safeFragment(v: any): string {
  return String(v ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 20);
}

/** Court identifiant hex à partir d'un id (fallback), sans donnée personnelle. */
function shortHex(id?: string | null): string {
  const hex = String(id ?? '').replace(/[^a-fA-F0-9]/g, '');
  return (hex.slice(0, 8) || '00000000').toUpperCase();
}

/**
 * Valide un pattern : seules les variables autorisées sont admises. Retourne la liste
 * des variables inconnues (vide = OK).
 */
export function invalidReferenceVariables(pattern: string): string[] {
  const bad: string[] = [];
  const allowed = new Set<string>(ALLOWED_REFERENCE_VARIABLES as readonly string[]);
  let m: RegExpExecArray | null;
  VAR_RE.lastIndex = 0;
  while ((m = VAR_RE.exec(pattern)) !== null) {
    if (!allowed.has(m[1])) bad.push(m[1]);
  }
  return bad;
}

/**
 * Génère une référence à partir d'un pattern (ex. "MAZ-{Year}-{SaleNumber}-{LotNumber}")
 * et d'un contexte. Fallback sécurisé si pattern absent ou données manquantes.
 */
export function generateBankingReference(
  pattern: string | null | undefined,
  ctx: ReferenceContext,
  prefix = 'MAZ',
): string {
  const year = ctx.year ?? new Date().getUTCFullYear();
  const values: Record<string, string> = {
    SaleNumber: safeFragment(ctx.saleNumber),
    LotNumber: safeFragment(ctx.lotNumber),
    LotId: shortHex(ctx.lotId),
    BuyerId: shortHex(ctx.buyerId),
    WinnerId: shortHex(ctx.winnerId),
    PaymentId: shortHex(ctx.paymentId),
    SettlementId: shortHex(ctx.settlementId),
    Year: String(year),
  };

  let ref: string;
  if (pattern && invalidReferenceVariables(pattern).length === 0) {
    ref = pattern.replace(VAR_RE, (_all, name: string) => values[name] ?? '');
  } else {
    // Fallback déterministe : prefix-YEAR-SALE-LOT ou -PAYMENTHEX si numéros absents.
    const sale = values.SaleNumber || null;
    const lot = values.LotNumber || null;
    const tail = sale && lot ? `${sale}-${lot}` : values.PaymentId || values.LotId;
    ref = `${safeFragment(prefix) || 'MAZ'}-${year}-${tail}`;
  }

  // Nettoyage final : caractères sûrs, pas d'espace, pas de double tiret, longueur bornée.
  ref = ref
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_LEN);
  return ref || `${safeFragment(prefix) || 'MAZ'}-${year}-${values.PaymentId}`;
}
