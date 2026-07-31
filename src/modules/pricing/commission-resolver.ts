/**
 * Sprint Commission V2 — RÉSOLVEUR CANONIQUE (logique PURE, sans DB/NestJS).
 *
 * Source de vérité UNIQUE du taux de commission VENDEUR par catégorie.
 * Modèle officiel MazadTN (intermédiaire / courtier) :
 *   - la commission porte UNIQUEMENT sur le vendeur ;
 *   - l'acheteur ne paie AUCUNE commission → `buyerRate` est TOUJOURS forcé à 0 ;
 *   - le taux dépend de la catégorie du lot, avec héritage vers la règle globale.
 *
 * Ordre de résolution déterministe :
 *   1. EXACT   — mapping direct de la catégorie du lot ;
 *   2. PARENT  — mapping d'une catégorie ancêtre (remontée parent_id) ;
 *   3. GLOBAL  — règle globale par défaut active (is_default) ;
 *   4. NONE    — aucune règle résoluble (erreur métier côté service).
 *
 * Testé par commission-resolver.spec.ts. Aucune valeur codée en dur ici.
 */

export type ResolutionType = 'EXACT' | 'PARENT' | 'GLOBAL' | 'NONE';

/**
 * D'OÙ vient la règle résolue (indépendant de la position hiérarchique) :
 *  - 'direct'  : pricing_rules.category_uuid (architecture cible) ;
 *  - 'mapping' : commission_category_mapping (fallback compat, à faire tendre vers 0 %) ;
 *  - 'global'  : règle globale par défaut ;
 *  - 'none'    : aucune règle.
 */
export type ResolutionSource = 'direct' | 'mapping' | 'global' | 'none';

/** Vue minimale d'une règle nécessaire à la résolution (taux en FRACTION : 0.05 = 5 %). */
export interface PricingRuleLite {
  id: number;
  label?: string | null;
  sellerRate: number; // fraction
  buyerRate?: number; // ignoré à la sortie (forcé 0), conservé pour audit
  isDefault: boolean;
  isActive: boolean;
  updatedAt?: Date | string | null;
  effectiveFrom?: Date | string | null; // null = toujours en vigueur (schéma additif)
  effectiveTo?: Date | string | null; // null = pas de fin
}

export interface ResolveCtx {
  /**
   * ARCHITECTURE CIBLE — categoryId (UUID) → règle DIRECTE (pricing_rules.category_uuid).
   * Source de vérité principale. Optionnel pour compat ascendante des tests.
   */
  rulesByCategoryUuid?: Map<string, PricingRuleLite>;
  /** FALLBACK compat — categoryId (UUID) → pricing_rule_id (INT) via commission_category_mapping. */
  mapping: Map<string, number>;
  /** categoryId (UUID) → parentId (UUID) | null. Hiérarchie des catégories = héritage. */
  parentOf: Map<string, string | null>;
  /** id (INT) → règle. */
  rulesById: Map<number, PricingRuleLite>;
  /** LA règle globale active (category_uuid NULL / is_default && is_active), dédupliquée ; null si absente. */
  globalRule: PricingRuleLite | null;
}

export interface SellerCommissionResolution {
  ruleId: number | null;
  /** Taux vendeur en FRACTION (0.05). */
  sellerRate: number;
  /** Taux vendeur en POURCENT (5). */
  sellerRatePercent: number;
  /** TOUJOURS 0 — l'acheteur ne paie aucune commission MazadTN. */
  buyerRate: 0;
  buyerRatePercent: 0;
  /** Catégorie qui a fourni la règle (EXACT/PARENT) ; null pour GLOBAL/NONE. */
  sourceCategoryId: string | null;
  resolutionType: ResolutionType;
  /** Provenance de la règle (direct/mapping/global/none) — pour le suivi de migration. */
  source: ResolutionSource;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  ruleVersion: string | null;
  label: string | null;
}

const MAX_HOPS = 24;

function asDate(d?: Date | string | null): Date | null {
  if (!d) return null;
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/** Une règle est-elle en vigueur à `at` ? (bornes nulles = ouvertes). */
export function isRuleEffective(rule: PricingRuleLite, at: Date): boolean {
  if (!rule.isActive) return false;
  const from = asDate(rule.effectiveFrom);
  const to = asDate(rule.effectiveTo);
  if (from && at < from) return false; // règle future
  if (to && at >= to) return false; // règle expirée
  return true;
}

/**
 * Combien de règles globales par défaut ACTIVES existent ? (>1 = conflit).
 * Le service doit refuser/alerter si le résultat est > 1.
 */
export function countActiveDefaultRules(rules: Iterable<PricingRuleLite>): number {
  let n = 0;
  for (const r of rules) if (r.isDefault && r.isActive) n++;
  return n;
}

/**
 * PHASE 6 — Montants VENDEUR canoniques à partir du prix adjugé et du taux
 * vendeur (fraction). L'acheteur ne paie AUCUN frais : buyerFee = 0 et le total
 * acheteur = prix adjugé. round3 (millimes). Fonction PURE.
 */
export function computeSellerSettlement(
  adjPrice: number,
  sellerRateFraction: number,
): { commissionAmount: number; sellerNetAmount: number; buyerFee: 0; buyerTotalAmount: number } {
  const adj = Number(adjPrice) || 0;
  const rate = Number(sellerRateFraction) || 0;
  const commissionAmount = Math.round(adj * rate * 1000) / 1000;
  const sellerNetAmount = Math.round((adj - commissionAmount) * 1000) / 1000;
  return { commissionAmount, sellerNetAmount, buyerFee: 0, buyerTotalAmount: adj };
}

/**
 * PHASE 2 — Plan de normalisation PUR des règles (idempotent, ne mute rien).
 * Politique validée (lancement 5 % toutes catégories) :
 *   - garde la règle globale par défaut active la plus ancienne (à normaliser 5 %/0 %) ;
 *   - buyer_rate = 0 sur TOUTES les règles ;
 *   - toute règle active AUTRE que la globale gardée est désactivée (jamais supprimée).
 * After-state garanti par la politique : exactement 1 globale active, 0 règle active à buyer_rate>0.
 */
export function planRuleNormalization(rules: PricingRuleLite[]): {
  keepId: number | null;
  perRule: Array<{ id: number; isGlobal: boolean; buyerRateToZero: boolean; deactivate: boolean }>;
  activeGlobalsAfter: number;
  activeBuyerGtZeroAfter: number;
  activeRulesAfter: number;
} {
  const defaults = rules.filter((r) => r.isDefault).sort((a, b) => a.id - b.id);
  const activeDefaults = defaults.filter((r) => r.isActive);
  const keepId = (activeDefaults[0] ?? defaults[0])?.id ?? null;
  const perRule = rules.map((r) => ({
    id: r.id,
    isGlobal: r.id === keepId,
    buyerRateToZero: Number(r.buyerRate ?? 0) !== 0,
    deactivate: r.id !== keepId && r.isActive, // tout sauf le global gardé
  }));
  return {
    keepId,
    perRule,
    activeGlobalsAfter: keepId != null ? 1 : 0,
    activeBuyerGtZeroAfter: 0, // buyer_rate=0 imposé partout
    activeRulesAfter: keepId != null ? 1 : 0, // seule la globale reste active
  };
}

function build(
  rule: PricingRuleLite | null,
  type: ResolutionType,
  sourceCategoryId: string | null,
  source: ResolutionSource,
): SellerCommissionResolution {
  if (!rule) {
    return {
      ruleId: null, sellerRate: 0, sellerRatePercent: 0, buyerRate: 0, buyerRatePercent: 0,
      sourceCategoryId: null, resolutionType: 'NONE', source: 'none', effectiveFrom: null, effectiveTo: null,
      ruleVersion: null, label: null,
    };
  }
  const sellerRate = Number(rule.sellerRate) || 0;
  const from = asDate(rule.effectiveFrom);
  const to = asDate(rule.effectiveTo);
  return {
    ruleId: rule.id,
    sellerRate,
    sellerRatePercent: Math.round(sellerRate * 10000) / 100,
    buyerRate: 0,        // FORCÉ — acheteur = 0 commission
    buyerRatePercent: 0,
    sourceCategoryId,
    resolutionType: type,
    source,
    effectiveFrom: from ? from.toISOString() : null,
    effectiveTo: to ? to.toISOString() : null,
    ruleVersion: rule.updatedAt ? new Date(rule.updatedAt).toISOString() : null,
    label: rule.label ?? null,
  };
}

/**
 * Résout la règle de commission VENDEUR applicable à une catégorie.
 * Déterministe, sans effet de bord. `buyerRate` toujours 0 en sortie.
 */
export function resolveSellerCommission(
  categoryId: string | null,
  ctx: ResolveCtx,
  effectiveDate: Date = new Date(),
): SellerCommissionResolution {
  // 1-2. Remontée catégorie → parents via la HIÉRARCHIE des catégories (anti-cycle,
  // borne d'anti-boucle + protection catégorie inexistante/hiérarchie cassée).
  let catId: string | null = categoryId ?? null;
  let hops = 0;
  const seen = new Set<string>();
  while (catId && hops < MAX_HOPS && !seen.has(catId)) {
    seen.add(catId);
    const type: ResolutionType = catId === categoryId ? 'EXACT' : 'PARENT';

    // (a) DIRECT — pricing_rules.category_uuid (source de vérité principale).
    const direct = ctx.rulesByCategoryUuid?.get(catId);
    if (direct && isRuleEffective(direct, effectiveDate)) {
      return build(direct, type, catId, 'direct');
    }

    // (b) FALLBACK — commission_category_mapping (compat, à faire disparaître).
    // Une règle inactive/non-effective NE bloque pas : on retombe sur GLOBAL.
    const ruleId = ctx.mapping.get(catId);
    if (ruleId != null) {
      const rule = ctx.rulesById.get(ruleId);
      if (rule && isRuleEffective(rule, effectiveDate)) {
        return build(rule, type, catId, 'mapping');
      }
    }

    catId = ctx.parentOf.get(catId) ?? null; // remontée parent_id
    hops++;
  }

  // 3. Fallback GLOBAL (règle par défaut active + en vigueur).
  if (ctx.globalRule && isRuleEffective(ctx.globalRule, effectiveDate)) {
    return build(ctx.globalRule, 'GLOBAL', null, 'global');
  }

  // 4. Rien de résoluble.
  return build(null, 'NONE', null, 'none');
}
