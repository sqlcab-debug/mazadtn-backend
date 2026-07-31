import {
  CommissionEngineService,
  CommissionRuleNotFoundException,
} from '../../src/modules/pricing/commission-engine.service';
import { PricingRuleLite } from '../../src/modules/pricing/commission-resolver';

/**
 * Tests unitaires du moteur Commission V2 — ARCHITECTURE CIBLE (V2.1) :
 * résolution DIRECTE par category_uuid + fallback mapping + fallback GLOBAL,
 * moteur lecture seule, buyer_rate = 0, immuabilité du snapshot, non-rétroactivité.
 */
function makeRule(over: any = {}): any {
  return {
    id: 1, label: 'Règle globale (défaut)', isDefault: true, isActive: true, categoryId: null,
    buyerRate: 0, buyerRateMin: 0, buyerRateMax: 0,
    sellerRate: 0.05, sellerRateMin: 0.01, sellerRateMax: 0.1,
    minFeeBuyer: 0, maxFeeBuyer: null, minFeeSeller: 0, maxFeeSeller: null, ...over,
  };
}

function lite(r: any): PricingRuleLite {
  return {
    id: r.id, label: r.label, sellerRate: Number(r.sellerRate), buyerRate: Number(r.buyerRate),
    isDefault: !!r.isDefault, isActive: !!r.isActive,
  };
}

/** Contexte de résolution en mémoire (comme PricingContextLoader.load()). */
function makeCtx(opts: {
  rules: any[];
  direct?: Array<[string, number]>;
  mapping?: Array<[string, number]>;
  parents?: Array<[string, string | null]>;
}) {
  const rulesById = new Map<number, PricingRuleLite>(opts.rules.map((r) => [r.id, lite(r)]));
  const rulesByCategoryUuid = new Map<string, PricingRuleLite>(
    (opts.direct ?? []).map(([c, id]) => [c, rulesById.get(id)!]),
  );
  const defaults = [...rulesById.values()].filter((r) => r.isDefault && r.isActive);
  const mapping = new Map<string, number>(opts.mapping ?? []);
  return {
    rulesByCategoryUuid,
    mapping,
    parentOf: new Map<string, string | null>(opts.parents ?? []),
    rulesById,
    globalRule: defaults.length === 1 ? defaults[0] : null,
    defaultConflict: defaults.length > 1,
    directRulesCount: rulesByCategoryUuid.size,
    mappingRulesCount: mapping.size,
    categoriesCount: 0,
  };
}

const ADMIN = ['admin', 'super_admin', 'superadmin'];
const VEHICULES = makeRule({ id: 2, label: 'Véhicules', isDefault: false, sellerRate: 0.03 });

describe('CommissionEngineService (V2.1 — architecture directe)', () => {
  let snapshotRepo: any, auditRepo: any, overrideRepo: any, ruleRepo: any, lotRepo: any;
  let dataSource: any, config: any, contextLoader: any, ruleCache: any;
  let svc: CommissionEngineService;

  beforeEach(() => {
    snapshotRepo = { findOne: jest.fn().mockResolvedValue(null), create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => ({ id: 'snap', ...x })) };
    auditRepo = { create: jest.fn((x: any) => x), save: jest.fn().mockResolvedValue({}) };
    overrideRepo = { create: jest.fn((x: any) => x), save: jest.fn().mockResolvedValue({}) };
    ruleRepo = {
      find: jest.fn().mockResolvedValue([makeRule({}), VEHICULES]),
      findOne: jest.fn(async ({ where }: any) => (where?.id === 2 ? VEHICULES : makeRule({}))),
    };
    lotRepo = { find: jest.fn().mockResolvedValue([]) };
    dataSource = {
      query: jest.fn((sql: string) => {
        if (/name_fr/.test(sql)) return Promise.resolve([{ name_fr: 'Voitures particulières', name_ar: null, name_en: null, code: null }]);
        return Promise.resolve([]);
      }),
    };
    config = {
      isV2Enabled: jest.fn().mockReturnValue(true),
      isShadowMode: jest.fn().mockReturnValue(false),
      isRuleCacheEnabled: jest.fn().mockReturnValue(false),
      isManualRateAllowed: (r: string) => ADMIN.includes(String(r || '').toLowerCase()),
    };
    // Par défaut : cat-1 mappée (fallback) vers la règle Véhicules (id 2).
    contextLoader = { load: jest.fn().mockResolvedValue(makeCtx({ rules: [makeRule({}), VEHICULES], mapping: [['cat-1', 2]] })) };
    ruleCache = { get: jest.fn().mockResolvedValue(null) };
    svc = new CommissionEngineService(
      snapshotRepo, auditRepo, overrideRepo, ruleRepo, lotRepo, dataSource, config, contextLoader, ruleCache,
    );
  });

  it('flag OFF → snapshot no-op', async () => {
    config.isV2Enabled.mockReturnValue(false);
    expect(await svc.snapshotLotForPublication({ id: 'l1', categoryId: 'cat-1' } as any, 'a')).toBeNull();
  });

  it('résolution DIRECTE par category_uuid (matchedBy=category_uuid)', async () => {
    contextLoader.load.mockResolvedValue(makeCtx({ rules: [makeRule({}), VEHICULES], direct: [['cat-1', 2]] }));
    const { rule, matchedBy } = await svc.resolveRuleForLot({ categoryId: 'cat-1' } as any);
    expect(rule.label).toBe('Véhicules');
    expect(matchedBy).toBe('category_uuid');
  });

  it('résolution par FALLBACK mapping (matchedBy=mapping)', async () => {
    const { rule, matchedBy } = await svc.resolveRuleForLot({ categoryId: 'cat-1' } as any);
    expect(rule.label).toBe('Véhicules');
    expect(matchedBy).toBe('mapping');
  });

  it('résolution par REMONTÉE PARENT via mapping (matchedBy=mapping_inherited)', async () => {
    contextLoader.load.mockResolvedValue(
      makeCtx({ rules: [makeRule({}), VEHICULES], mapping: [['parent-1', 2]], parents: [['leaf-1', 'parent-1'], ['parent-1', null]] }),
    );
    const { rule, matchedBy } = await svc.resolveRuleForLot({ categoryId: 'leaf-1' } as any);
    expect(rule.label).toBe('Véhicules');
    expect(matchedBy).toBe('mapping_inherited');
  });

  it('aucune règle spécifique mais règle globale présente → matchedBy=global (plus d\'erreur)', async () => {
    contextLoader.load.mockResolvedValue(makeCtx({ rules: [makeRule({})] })); // seule la globale
    const { rule, matchedBy } = await svc.resolveRuleForLot({ categoryId: 'inconnue' } as any);
    expect(matchedBy).toBe('global');
    expect(rule.isDefault).toBe(true);
  });

  it('aucune règle résoluble (pas même de globale) → erreur métier', async () => {
    contextLoader.load.mockResolvedValue(makeCtx({ rules: [VEHICULES] })); // aucune globale active
    await expect(svc.resolveRuleForLot({ categoryId: 'x' } as any)).rejects.toBeInstanceOf(CommissionRuleNotFoundException);
  });

  it('conflit de règles globales → erreur métier', async () => {
    contextLoader.load.mockResolvedValue(
      makeCtx({ rules: [makeRule({}), makeRule({ id: 3, label: 'G2' })] }), // 2 défauts actifs
    );
    await expect(svc.resolveRuleForLot({ categoryId: 'cat-1' } as any)).rejects.toBeInstanceOf(CommissionRuleNotFoundException);
  });

  it('snapshot créé (buyerRate figé à 0) + immuable', async () => {
    const snap = await svc.snapshotLotForPublication({ id: 'l1', saleId: 's1', categoryId: 'cat-1', vatApplicable: false } as any, 'admin-1');
    expect(snapshotRepo.save).toHaveBeenCalledTimes(1);
    expect(snap!.pricingRuleLabel).toBe('Véhicules');
    expect(Number(snap!.buyerRate)).toBe(0); // acheteur = 0
    snapshotRepo.findOne.mockResolvedValue({ id: 'existing', lotId: 'l1' });
    const snap2 = await svc.snapshotLotForPublication({ id: 'l1', categoryId: 'cat-1' } as any, 'x');
    expect(snap2!.id).toBe('existing');
  });

  it('overrides : sellerRate admin OK ; buyerRate>0 interdit ; non-admin refusé ; sans raison refusé ; hors bornes refusé', async () => {
    const ok = await svc.snapshotLotForPublication(
      { id: 'lo1', categoryId: 'cat-1' } as any,
      { actorId: 'a', actorRole: 'admin', override: { sellerRate: 0.06, reason: 'ok' } },
    );
    expect(ok!.isOverride).toBe(true);
    // buyer > 0 interdit (modèle courtier)
    await expect(svc.snapshotLotForPublication(
      { id: 'lo2', categoryId: 'cat-1' } as any,
      { actorId: 'a', actorRole: 'admin', override: { buyerRate: 0.14, reason: 'x' } },
    )).rejects.toThrow(/BUYER_COMMISSION_FORBIDDEN|acheteur/);
    // non-admin refusé
    await expect(svc.snapshotLotForPublication(
      { id: 'lo3', categoryId: 'cat-1' } as any,
      { actorId: 'u', actorRole: 'seller', override: { sellerRate: 0.06, reason: 'x' } },
    )).rejects.toThrow(/ADMIN/);
    // sans raison
    await expect(svc.snapshotLotForPublication(
      { id: 'lo4', categoryId: 'cat-1' } as any,
      { actorId: 'a', actorRole: 'admin', override: { sellerRate: 0.06, reason: '' } },
    )).rejects.toThrow();
    // hors bornes
    await expect(svc.snapshotLotForPublication(
      { id: 'lo5', categoryId: 'cat-1' } as any,
      { actorId: 'a', actorRole: 'admin', override: { sellerRate: 0.5, reason: 'trop' } },
    )).rejects.toThrow();
  });

  it('clôture : commission depuis le SNAPSHOT (non-rétroactivité) + diff legacy', async () => {
    snapshotRepo.findOne.mockResolvedValue({ lotId: 'l1', pricingRuleId: 2, buyerRate: 0, sellerRate: 0.05, buyerFeePercent: 0, sellerFeePercent: 5, minFeeBuyer: 0, maxFeeBuyer: null, minFeeSeller: 0, maxFeeSeller: null, vatApplicable: false });
    const r = await svc.computeClosingCommission({ id: 'l1', currentPrice: '10000', buyer_fee_percent: 5 });
    expect(r!.buyerFeeAmount).toBeCloseTo(0); // acheteur = 0
    expect(r!.sellerFeeAmount).toBeCloseTo(500); // 5 % vendeur
    expect(r!.legacyBuyerFeeAmount).toBeCloseTo(500); // trace de l'ancien 5 % acheteur
    expect(r!.buyerFeeDiff).toBeCloseTo(-500); // v2(0) - legacy(500)
  });

  it('non-rétroactivité : règle modifiée après snapshot → clôture inchangée', async () => {
    snapshotRepo.findOne.mockResolvedValue({ lotId: 'l1', buyerRate: 0, sellerRate: 0.05, buyerFeePercent: 0, sellerFeePercent: 5, minFeeBuyer: 0, maxFeeBuyer: null, minFeeSeller: 0, maxFeeSeller: null, vatApplicable: false });
    ruleRepo.find.mockResolvedValue([makeRule({ id: 2, label: 'Véhicules', isDefault: false, sellerRate: 0.25 })]);
    const r = await svc.computeClosingCommission({ id: 'l1', currentPrice: '10000' });
    expect(r!.sellerFeeAmount).toBeCloseTo(500); // reste 5 % (snapshot), pas 25 %
  });
});
