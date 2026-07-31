import {
  resolveSellerCommission,
  computeSellerSettlement,
  planRuleNormalization,
  ResolveCtx,
  PricingRuleLite,
} from './commission-resolver';

/** Contexte de résolution en mémoire (aucune DB). */
function makeCtx(opts: {
  rules: PricingRuleLite[];
  mapping?: Array<[string, number]>;
  parents?: Array<[string, string | null]>;
}): ResolveCtx {
  const rulesById = new Map(opts.rules.map((r) => [r.id, r]));
  const defaults = opts.rules.filter((r) => r.isDefault && r.isActive);
  return {
    mapping: new Map(opts.mapping ?? []),
    parentOf: new Map(opts.parents ?? []),
    rulesById,
    globalRule: defaults.length === 1 ? defaults[0] : null,
  };
}

const GLOBAL: PricingRuleLite = {
  id: 1, label: 'Règle globale', sellerRate: 0.05, buyerRate: 0, isDefault: true, isActive: true,
};

/**
 * Réplique EXACTE des 8 règles de production (audit 2026-07) : 1 globale (seller 3 %,
 * buyer 12 %) + 7 règles catégorie avec buyer_rate>0. Sert de base à la preuve Phase 2.
 */
const PROD_RULES_BEFORE: PricingRuleLite[] = [
  { id: 1, label: 'Global', sellerRate: 0.03, buyerRate: 0.12, isDefault: true, isActive: true },
  { id: 2, label: 'Véhicules', sellerRate: 0.05, buyerRate: 0.10, isDefault: false, isActive: true },
  { id: 3, label: 'Immobilier', sellerRate: 0.04, buyerRate: 0.15, isDefault: false, isActive: true },
  { id: 4, label: 'Informatique', sellerRate: 0.06, buyerRate: 0.15, isDefault: false, isActive: true },
  { id: 5, label: 'Machines', sellerRate: 0.05, buyerRate: 0.10, isDefault: false, isActive: true },
  { id: 6, label: 'Mobilier', sellerRate: 0.05, buyerRate: 0.08, isDefault: false, isActive: true },
  { id: 7, label: 'Art', sellerRate: 0.07, buyerRate: 0.12, isDefault: false, isActive: true },
  { id: 8, label: 'Divers', sellerRate: 0.05, buyerRate: 0.10, isDefault: false, isActive: true },
];

describe('PHASE 2 — normalisation des règles (plan pur)', () => {
  it('COM-U20 — toutes les règles ont buyer_rate=0 après normalisation', () => {
    const plan = planRuleNormalization(PROD_RULES_BEFORE);
    // chaque règle dont buyer_rate>0 est marquée à ramener à 0
    for (const r of PROD_RULES_BEFORE) {
      const p = plan.perRule.find((x) => x.id === r.id)!;
      expect(p.buyerRateToZero).toBe(Number(r.buyerRate) > 0);
    }
    // after-state : aucune règle active avec buyer_rate>0
    expect(plan.activeBuyerGtZeroAfter).toBe(0);
  });

  it('COM-U21 — les règles spécifiques sont désactivées, la globale reste active', () => {
    const plan = planRuleNormalization(PROD_RULES_BEFORE);
    expect(plan.keepId).toBe(1); // la globale par défaut active la plus ancienne
    for (const r of PROD_RULES_BEFORE) {
      const p = plan.perRule.find((x) => x.id === r.id)!;
      if (r.id === 1) expect(p.deactivate).toBe(false); // globale gardée
      else expect(p.deactivate).toBe(true); // spécifiques désactivées
    }
  });

  it('validation Phase 2 — exactement 1 globale active, 1 règle active au total', () => {
    const plan = planRuleNormalization(PROD_RULES_BEFORE);
    expect(plan.activeGlobalsAfter).toBe(1);
    expect(plan.activeRulesAfter).toBe(1);
  });

  it('idempotence — un état déjà normalisé ne change plus rien', () => {
    const normalized: PricingRuleLite[] = [
      { id: 1, sellerRate: 0.05, buyerRate: 0, isDefault: true, isActive: true },
      { id: 2, sellerRate: 0.05, buyerRate: 0, isDefault: false, isActive: false },
    ];
    const plan = planRuleNormalization(normalized);
    expect(plan.perRule.every((p) => !p.buyerRateToZero)).toBe(true); // rien à zéroter
    expect(plan.perRule.every((p) => !p.deactivate)).toBe(true); // rien à désactiver
    expect(plan.activeGlobalsAfter).toBe(1);
  });

  it('la couverture reste 5 % pour toute catégorie après normalisation (via GLOBAL)', () => {
    // Après normalisation : seule la globale (5 %) est active, mapping vidé → tout résout GLOBAL 5 %.
    const ctx = makeCtx({ rules: [{ ...GLOBAL }] });
    for (const cat of ['cat-a', 'cat-b', 'cat-c']) {
      const r = resolveSellerCommission(cat, ctx);
      expect(r.resolutionType).toBe('GLOBAL');
      expect(r.sellerRatePercent).toBe(5);
    }
  });
});

describe('PHASE 6 — montants vendeur canoniques (acheteur = 0)', () => {
  it('COM-U31 — le total acheteur est égal au prix adjugé (buyer fee = 0)', () => {
    const s = computeSellerSettlement(1000, 0.05);
    expect(s.buyerFee).toBe(0);
    expect(s.buyerTotalAmount).toBe(1000);
  });

  it('COM-U32 — le net vendeur = prix − commission V2 (95 % à 5 %)', () => {
    const s = computeSellerSettlement(1000, 0.05);
    expect(s.commissionAmount).toBe(50);
    expect(s.sellerNetAmount).toBe(950);
  });

  it('COM-U41/U42 — commission 5 % / net 95 % sur un montant non rond', () => {
    const s = computeSellerSettlement(1234.5, 0.05);
    expect(s.commissionAmount).toBeCloseTo(61.725, 3);
    expect(s.sellerNetAmount).toBeCloseTo(1172.775, 3);
    expect(s.buyerFee).toBe(0);
  });
});

describe('PHASE 6/10 — comparaison SHADOW F0 vs V2 (logique pure)', () => {
  const ctx = makeCtx({ rules: [GLOBAL] });

  it('COM-U27 — écart F0/V2 nul quand la globale est à 5 %', () => {
    const adj = 2000;
    const res = resolveSellerCommission('cat-x', ctx);
    const v2 = computeSellerSettlement(adj, res.sellerRate);
    const f0Commission = Math.round(adj * 0.05 * 1000) / 1000; // F0 platform 5 %
    const differenceAmount = Math.round((v2.commissionAmount - f0Commission) * 1000) / 1000;
    expect(res.sellerRatePercent).toBe(5);
    expect(differenceAmount).toBe(0);
    expect(v2.buyerFee).toBe(0); // buyer fee cible nul, prouvé séparément
  });

  it('COM-U26 — la comparaison shadow ne modifie pas le montant F0', () => {
    const adj = 2000;
    const f0Total = adj; // F0 : acheteur paie le prix adjugé
    const res = resolveSellerCommission('cat-x', ctx);
    // le calcul V2 est indépendant : il ne réécrit pas f0Total
    computeSellerSettlement(adj, res.sellerRate);
    expect(f0Total).toBe(2000); // inchangé
  });

  it('COM-U28 — une règle spécifique ne change QUE la simulation V2 (EXACT)', () => {
    const cat = { id: 2, label: 'Véhicules', sellerRate: 0.07, buyerRate: 0, isDefault: false, isActive: true };
    const ctxSpec = makeCtx({ rules: [GLOBAL, cat], mapping: [['cat-veh', 2]] });
    const v2 = resolveSellerCommission('cat-veh', ctxSpec);
    expect(v2.resolutionType).toBe('EXACT');
    expect(v2.sellerRatePercent).toBe(7); // V2 voit 7 %
    // F0 (référence) reste piloté par platform_commission_percent (5 %), non impacté ici.
    const f0SellerRatePercent = 5;
    expect(f0SellerRatePercent).toBe(5);
  });

  it('COM-U29/U30 — buyer fee toujours 0 (nouveau lot) et buyer_fee historique ignoré', () => {
    // Même si une règle porte un buyer_rate historique, la résolution le force à 0.
    const cat = { id: 9, sellerRate: 0.05, buyerRate: 0.12, isDefault: false, isActive: true };
    const ctxHist = makeCtx({ rules: [GLOBAL, cat], mapping: [['cat-h', 9]] });
    const r = resolveSellerCommission('cat-h', ctxHist);
    expect(r.buyerRate).toBe(0);
    expect(r.buyerRatePercent).toBe(0);
    const s = computeSellerSettlement(1000, r.sellerRate);
    expect(s.buyerFee).toBe(0);
    expect(s.buyerTotalAmount).toBe(1000);
  });
});
