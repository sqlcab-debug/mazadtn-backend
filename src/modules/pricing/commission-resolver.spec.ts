import {
  resolveSellerCommission,
  countActiveDefaultRules,
  isRuleEffective,
  ResolveCtx,
  PricingRuleLite,
} from './commission-resolver';

/** Fabrique un contexte de résolution en mémoire (aucune DB). */
function makeCtx(opts: {
  rules: PricingRuleLite[];
  mapping?: Array<[string, number]>; // categoryId -> ruleId
  parents?: Array<[string, string | null]>; // categoryId -> parentId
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

describe('Résolveur canonique de commission vendeur', () => {
  it('COM-U01 — la règle globale retourne 5 %', () => {
    const ctx = makeCtx({ rules: [GLOBAL] });
    const r = resolveSellerCommission('cat-uuid-A', ctx);
    expect(r.resolutionType).toBe('GLOBAL');
    expect(r.sellerRatePercent).toBe(5);
    expect(r.sellerRate).toBeCloseTo(0.05, 6);
    expect(r.ruleId).toBe(1);
  });

  it('COM-U02 — une catégorie sans règle spécifique hérite de 5 % (GLOBAL)', () => {
    const ctx = makeCtx({ rules: [GLOBAL], parents: [['cat-child', 'cat-parent'], ['cat-parent', null]] });
    const r = resolveSellerCommission('cat-child', ctx);
    expect(r.resolutionType).toBe('GLOBAL');
    expect(r.sellerRatePercent).toBe(5);
  });

  it('COM-U03 — une règle catégorie à 7 % remplace la règle globale (EXACT)', () => {
    const cat = { id: 2, label: 'Véhicules', sellerRate: 0.07, isDefault: false, isActive: true };
    const ctx = makeCtx({ rules: [GLOBAL, cat], mapping: [['cat-veh', 2]] });
    const r = resolveSellerCommission('cat-veh', ctx);
    expect(r.resolutionType).toBe('EXACT');
    expect(r.sellerRatePercent).toBe(7);
    expect(r.sourceCategoryId).toBe('cat-veh');
  });

  it('COM-U04 — une sous-catégorie hérite de son parent (PARENT)', () => {
    const cat = { id: 3, label: 'Info', sellerRate: 0.04, isDefault: false, isActive: true };
    const ctx = makeCtx({
      rules: [GLOBAL, cat],
      mapping: [['cat-info', 3]], // seul le parent est mappé
      parents: [['cat-laptop', 'cat-info'], ['cat-info', null]],
    });
    const r = resolveSellerCommission('cat-laptop', ctx);
    expect(r.resolutionType).toBe('PARENT');
    expect(r.sellerRatePercent).toBe(4);
    expect(r.sourceCategoryId).toBe('cat-info');
  });

  it('COM-U05 — sans mapping spécifique, retour automatique à 5 % (GLOBAL)', () => {
    // mapping vidé (règle spécifique "supprimée") → GLOBAL
    const cat = { id: 2, sellerRate: 0.07, isDefault: false, isActive: true };
    const ctx = makeCtx({ rules: [GLOBAL, cat], mapping: [] });
    const r = resolveSellerCommission('cat-veh', ctx);
    expect(r.resolutionType).toBe('GLOBAL');
    expect(r.sellerRatePercent).toBe(5);
  });

  it('COM-U06 — buyerRate est TOUJOURS 0 (même si la règle en a un)', () => {
    const cat = { id: 4, sellerRate: 0.03, buyerRate: 0.12, isDefault: false, isActive: true };
    const ctx = makeCtx({ rules: [GLOBAL, cat], mapping: [['cat-x', 4]] });
    const r = resolveSellerCommission('cat-x', ctx);
    expect(r.buyerRate).toBe(0);
    expect(r.buyerRatePercent).toBe(0);
    // et la globale aussi
    expect(resolveSellerCommission('cat-autre', ctx).buyerRate).toBe(0);
  });

  it('COM-U07 — une règle inactive est ignorée → fallback GLOBAL', () => {
    const cat = { id: 5, sellerRate: 0.15, isDefault: false, isActive: false }; // INACTIVE
    const ctx = makeCtx({ rules: [GLOBAL, cat], mapping: [['cat-y', 5]] });
    const r = resolveSellerCommission('cat-y', ctx);
    expect(r.resolutionType).toBe('GLOBAL');
    expect(r.sellerRatePercent).toBe(5);
  });

  it('COM-U08 — une règle future n\'est pas utilisée avant sa date', () => {
    const future = { id: 6, sellerRate: 0.09, isDefault: false, isActive: true, effectiveFrom: '2999-01-01' };
    const ctx = makeCtx({ rules: [GLOBAL, future], mapping: [['cat-z', 6]] });
    const r = resolveSellerCommission('cat-z', ctx, new Date('2026-07-20'));
    expect(r.resolutionType).toBe('GLOBAL'); // future ignorée → GLOBAL
    expect(r.sellerRatePercent).toBe(5);
  });

  it('COM-U09 — une règle expirée est ignorée', () => {
    const expired = { id: 7, sellerRate: 0.09, isDefault: false, isActive: true, effectiveTo: '2020-01-01' };
    const ctx = makeCtx({ rules: [GLOBAL, expired], mapping: [['cat-w', 7]] });
    const r = resolveSellerCommission('cat-w', ctx, new Date('2026-07-20'));
    expect(r.resolutionType).toBe('GLOBAL');
    expect(r.sellerRatePercent).toBe(5);
  });

  it('COM-U10 — conflit de règles globales détecté (>1 défaut actif)', () => {
    const rules: PricingRuleLite[] = [
      GLOBAL,
      { id: 99, sellerRate: 0.08, isDefault: true, isActive: true },
    ];
    expect(countActiveDefaultRules(rules)).toBe(2); // le service doit refuser
    const ctx = makeCtx({ rules });
    // ctx.globalRule = null quand conflit → NONE (pas de choix arbitraire)
    expect(ctx.globalRule).toBeNull();
    expect(resolveSellerCommission('cat-any', ctx).resolutionType).toBe('NONE');
  });

  it('NONE — aucune règle globale → résolution NONE', () => {
    const ctx = makeCtx({ rules: [{ id: 8, sellerRate: 0.05, isDefault: false, isActive: true }] });
    const r = resolveSellerCommission('cat-any', ctx);
    expect(r.resolutionType).toBe('NONE');
    expect(r.ruleId).toBeNull();
  });

  it('UUID mapping — clé exacte respectée, pas de collision', () => {
    const cat = { id: 2, sellerRate: 0.07, isDefault: false, isActive: true };
    const ctx = makeCtx({ rules: [GLOBAL, cat], mapping: [['11111111-1111-1111-1111-111111111111', 2]] });
    expect(resolveSellerCommission('11111111-1111-1111-1111-111111111111', ctx).resolutionType).toBe('EXACT');
    expect(resolveSellerCommission('22222222-2222-2222-2222-222222222222', ctx).resolutionType).toBe('GLOBAL');
  });

  it('Catégorie orpheline (parent inconnu, cycle) → GLOBAL sans boucler', () => {
    const ctx = makeCtx({ rules: [GLOBAL], parents: [['a', 'b'], ['b', 'a']] }); // cycle a↔b
    const r = resolveSellerCommission('a', ctx);
    expect(r.resolutionType).toBe('GLOBAL'); // ne boucle pas, retombe GLOBAL
  });

  it('isRuleEffective — bornes ouvertes = toujours en vigueur', () => {
    expect(isRuleEffective(GLOBAL, new Date())).toBe(true);
    expect(isRuleEffective({ ...GLOBAL, isActive: false }, new Date())).toBe(false);
  });
});
