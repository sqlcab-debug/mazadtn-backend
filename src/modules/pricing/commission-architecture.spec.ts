import {
  resolveSellerCommission,
  ResolveCtx,
  PricingRuleLite,
} from './commission-resolver';

/**
 * Contexte de résolution ARCHITECTURE CIBLE : les règles sont rattachées DIRECTEMENT
 * à une catégorie (category_uuid). `mapping` reste disponible en fallback compat.
 */
function makeCtx(opts: {
  rules: PricingRuleLite[];
  direct?: Array<[string, number]>; // categoryUuid -> ruleId (pricing_rules.category_uuid)
  mapping?: Array<[string, number]>; // fallback: categoryUuid -> ruleId (commission_category_mapping)
  parents?: Array<[string, string | null]>; // categoryUuid -> parentUuid
}): ResolveCtx {
  const rulesById = new Map(opts.rules.map((r) => [r.id, r]));
  const rulesByCategoryUuid = new Map<string, PricingRuleLite>(
    (opts.direct ?? []).map(([cat, ruleId]) => [cat, rulesById.get(ruleId)!]),
  );
  const defaults = opts.rules.filter((r) => r.isDefault && r.isActive);
  return {
    rulesByCategoryUuid,
    mapping: new Map(opts.mapping ?? []),
    parentOf: new Map(opts.parents ?? []),
    rulesById,
    globalRule: defaults.length === 1 ? defaults[0] : null,
  };
}

const GLOBAL: PricingRuleLite = { id: 1, label: 'Global', sellerRate: 0.05, buyerRate: 0, isDefault: true, isActive: true };
const SERVEURS: PricingRuleLite = { id: 2, label: 'Serveurs', sellerRate: 0.07, buyerRate: 0, isDefault: false, isActive: true };
const INFO: PricingRuleLite = { id: 3, label: 'Informatique', sellerRate: 0.06, buyerRate: 0, isDefault: false, isActive: true };

describe('ARCHITECTURE Commission V2 — résolution directe par category_uuid', () => {
  it('ARCH-U01 — nouvelle catégorie (aucune règle) → GLOBAL 5 %', () => {
    const ctx = makeCtx({ rules: [GLOBAL] });
    const r = resolveSellerCommission('cat-nouvelle', ctx);
    expect(r.resolutionType).toBe('GLOBAL');
    expect(r.source).toBe('global');
    expect(r.sellerRatePercent).toBe(5);
  });

  it('ARCH-U02 — nouvelle sous-catégorie → hérite du parent (direct)', () => {
    const ctx = makeCtx({
      rules: [GLOBAL, INFO],
      direct: [['cat-info', 3]], // seul le parent porte la règle
      parents: [['cat-laptop', 'cat-info'], ['cat-info', null]],
    });
    const r = resolveSellerCommission('cat-laptop', ctx);
    expect(r.resolutionType).toBe('PARENT');
    expect(r.source).toBe('direct');
    expect(r.sellerRatePercent).toBe(6);
    expect(r.sourceCategoryId).toBe('cat-info');
  });

  it('ARCH-U03 — règle spécifique (Serveurs = 7 %) prioritaire sur le global', () => {
    const ctx = makeCtx({ rules: [GLOBAL, SERVEURS], direct: [['cat-serveurs', 2]] });
    const r = resolveSellerCommission('cat-serveurs', ctx);
    expect(r.resolutionType).toBe('EXACT');
    expect(r.source).toBe('direct');
    expect(r.sellerRatePercent).toBe(7);
    // une autre catégorie reste à 5 %
    expect(resolveSellerCommission('cat-autre', ctx).sellerRatePercent).toBe(5);
  });

  it('ARCH-U04 — suppression de la règle spécifique → retour GLOBAL 5 %', () => {
    // règle Serveurs retirée du direct ET du mapping → GLOBAL
    const ctx = makeCtx({ rules: [GLOBAL, SERVEURS], direct: [] });
    const r = resolveSellerCommission('cat-serveurs', ctx);
    expect(r.resolutionType).toBe('GLOBAL');
    expect(r.sellerRatePercent).toBe(5);
  });

  it('ARCH-U05 — boucle parent détectée → GLOBAL sans boucler', () => {
    const ctx = makeCtx({ rules: [GLOBAL], parents: [['a', 'b'], ['b', 'a']] });
    const r = resolveSellerCommission('a', ctx);
    expect(r.resolutionType).toBe('GLOBAL');
  });

  it('ARCH-U06 — catégorie orpheline (parent inconnu) → GLOBAL', () => {
    const ctx = makeCtx({ rules: [GLOBAL], parents: [['x', 'parent-inexistant']] });
    const r = resolveSellerCommission('x', ctx);
    expect(r.resolutionType).toBe('GLOBAL');
    expect(r.sellerRatePercent).toBe(5);
  });

  it('ARCH-U07 — migration UUID : résolution DIRECTE (source=direct)', () => {
    const ctx = makeCtx({ rules: [GLOBAL, SERVEURS], direct: [['cat-serveurs', 2]] });
    const r = resolveSellerCommission('cat-serveurs', ctx);
    expect(r.source).toBe('direct');
    expect(r.ruleId).toBe(2);
  });

  it('ARCH-U08 — fallback mapping quand aucune règle UUID directe', () => {
    // pas de direct, mais un mapping compat → source=mapping
    const ctx = makeCtx({ rules: [GLOBAL, SERVEURS], mapping: [['cat-serveurs', 2]] });
    const r = resolveSellerCommission('cat-serveurs', ctx);
    expect(r.resolutionType).toBe('EXACT');
    expect(r.source).toBe('mapping');
    expect(r.sellerRatePercent).toBe(7);
  });

  it('ARCH-U09 — le DIRECT a priorité sur le mapping ; sans les deux → GLOBAL', () => {
    // direct ET mapping présents → le direct gagne
    const ctxBoth = makeCtx({ rules: [GLOBAL, SERVEURS, INFO], direct: [['cat-x', 2]], mapping: [['cat-x', 3]] });
    const r1 = resolveSellerCommission('cat-x', ctxBoth);
    expect(r1.source).toBe('direct');
    expect(r1.ruleId).toBe(2);
    // mapping supprimé et pas de direct → GLOBAL
    const ctxNone = makeCtx({ rules: [GLOBAL, SERVEURS] });
    expect(resolveSellerCommission('cat-x', ctxNone).resolutionType).toBe('GLOBAL');
  });

  it('ARCH-U10 — le résolveur est PUR (lecture seule) : aucune mutation du contexte', () => {
    const ctx = makeCtx({ rules: [GLOBAL, SERVEURS], direct: [['cat-serveurs', 2]], mapping: [['cat-y', 2]] });
    const directBefore = ctx.rulesByCategoryUuid!.size;
    const mappingBefore = ctx.mapping.size;
    const rulesBefore = ctx.rulesById.size;
    const r1 = resolveSellerCommission('cat-serveurs', ctx);
    const r2 = resolveSellerCommission('cat-serveurs', ctx);
    // déterministe + aucun effet de bord sur les maps du contexte
    expect(r1).toEqual(r2);
    expect(ctx.rulesByCategoryUuid!.size).toBe(directBefore);
    expect(ctx.mapping.size).toBe(mappingBefore);
    expect(ctx.rulesById.size).toBe(rulesBefore);
  });
});
