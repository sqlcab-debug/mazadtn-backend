import { CommissionRuleCache } from './commission-rule-cache.service';
import { LoadedResolveContext } from './pricing-context-loader.service';
import { PricingRuleLite } from './commission-resolver';

const GLOBAL: PricingRuleLite = { id: 1, label: 'Global', sellerRate: 0.05, buyerRate: 0, isDefault: true, isActive: true };
const SERVEURS: PricingRuleLite = { id: 2, label: 'Serveurs', sellerRate: 0.07, buyerRate: 0, isDefault: false, isActive: true };

/** Construit un contexte de résolution en mémoire (comme le ferait PricingContextLoader). */
function buildCtx(opts: {
  rules: PricingRuleLite[];
  direct?: Array<[string, number]>;
  mapping?: Array<[string, number]>;
  parents?: Array<[string, string | null]>;
  categoriesCount?: number;
}): LoadedResolveContext {
  const rulesById = new Map(opts.rules.map((r) => [r.id, r]));
  const rulesByCategoryUuid = new Map<string, PricingRuleLite>(
    (opts.direct ?? []).map(([c, id]) => [c, rulesById.get(id)!]),
  );
  const defaults = opts.rules.filter((r) => r.isDefault && r.isActive);
  const mapping = new Map<string, number>(opts.mapping ?? []);
  return {
    rulesByCategoryUuid,
    mapping,
    parentOf: new Map(opts.parents ?? []),
    rulesById,
    globalRule: defaults.length === 1 ? defaults[0] : null,
    defaultConflict: defaults.length > 1,
    directRulesCount: rulesByCategoryUuid.size,
    mappingRulesCount: mapping.size,
    categoriesCount: opts.categoriesCount ?? 0,
  };
}

/** Loader mocké : ctx + catégories mutables, compte les appels (preuve « no SQL après warmup »). */
class FakeLoader {
  loadCalls = 0;
  loadCatCalls = 0;
  constructor(
    public ctx: LoadedResolveContext,
    public cats: Array<{ id: string; label: string | null }>,
  ) {}
  async load() { this.loadCalls++; return this.ctx; }
  async loadCategories() { this.loadCatCalls++; return this.cats; }
}

const configMock = { isRuleCacheEnabled: () => true, isRuleCacheWarmupOnBoot: () => false } as any;

function makeCache(loader: FakeLoader) {
  return new CommissionRuleCache(loader as any, configMock);
}

/** Scénario par défaut : global + 1 sous-catégorie héritant, 1 catégorie directe, 1 fallback mapping. */
function defaultScenario() {
  const ctx = buildCtx({
    rules: [GLOBAL, SERVEURS],
    direct: [['cat-serveurs', 2]],
    mapping: [['cat-legacy', 2]],
    parents: [['cat-serveurs-sub', 'cat-serveurs'], ['cat-serveurs', null]],
    categoriesCount: 4,
  });
  const cats = [
    { id: 'cat-serveurs', label: 'Serveurs' }, // direct EXACT
    { id: 'cat-serveurs-sub', label: 'Sous' }, // direct PARENT
    { id: 'cat-globale', label: 'Autre' }, // global
    { id: 'cat-legacy', label: 'Legacy' }, // mapping fallback
  ];
  return { ctx, cats };
}

describe('CommissionRuleCache (V2.1)', () => {
  it('CACHE-U01 — warmup charge toutes les catégories', async () => {
    const { ctx, cats } = defaultScenario();
    const loader = new FakeLoader(ctx, cats);
    const cache = makeCache(loader);
    await cache.warmup();
    expect(cache.isWarm()).toBe(true);
    expect(cache.statistics().size).toBe(4);
    expect(loader.loadCalls).toBe(1);
  });

  it('CACHE-U02 — hit : aucune requête loader après warmup', async () => {
    const { ctx, cats } = defaultScenario();
    const loader = new FakeLoader(ctx, cats);
    const cache = makeCache(loader);
    await cache.warmup();
    const r = await cache.get('cat-serveurs');
    expect(r?.ruleId).toBe(2);
    expect(cache.statistics().hits).toBe(1);
    expect(loader.loadCalls).toBe(1); // pas de rechargement
  });

  it('CACHE-U03 — miss : résout à la volée depuis le contexte (sans SQL supplémentaire)', async () => {
    const { ctx, cats } = defaultScenario();
    const loader = new FakeLoader(ctx, cats);
    const cache = makeCache(loader);
    await cache.warmup();
    const r = await cache.get('cat-inconnue'); // pas dans les cats initiales → miss puis calcul
    expect(r?.resolutionType).toBe('GLOBAL');
    expect(cache.statistics().misses).toBe(1);
    expect(loader.loadCalls).toBe(1); // ctx déjà chargé → pas de nouveau load
  });

  it('CACHE-U04 — invalidate retire une entrée (miss au prochain accès)', async () => {
    const { ctx, cats } = defaultScenario();
    const cache = makeCache(new FakeLoader(ctx, cats));
    await cache.warmup();
    cache.invalidate('cat-serveurs');
    expect(cache.statistics().size).toBe(3);
    await cache.get('cat-serveurs');
    expect(cache.statistics().misses).toBe(1);
  });

  it('CACHE-U05 — invalidateAll vide le cache et périme le contexte', async () => {
    const { ctx, cats } = defaultScenario();
    const cache = makeCache(new FakeLoader(ctx, cats));
    await cache.warmup();
    cache.invalidateAll();
    expect(cache.statistics().size).toBe(0);
    expect(cache.isWarm()).toBe(false);
  });

  it('CACHE-U06 — rebuild recharge le contexte et repeuple le cache', async () => {
    const { ctx, cats } = defaultScenario();
    const loader = new FakeLoader(ctx, cats);
    const cache = makeCache(loader);
    await cache.warmup();
    await cache.rebuild();
    expect(loader.loadCalls).toBe(2); // rechargé
    expect(cache.statistics().size).toBe(4);
  });

  it('CACHE-U07 — résolution parent (héritage) mémorisée avec inheritedFrom', async () => {
    const { ctx, cats } = defaultScenario();
    const cache = makeCache(new FakeLoader(ctx, cats));
    await cache.warmup();
    const r = await cache.get('cat-serveurs-sub');
    expect(r?.resolutionType).toBe('PARENT');
    expect(r?.source).toBe('direct');
    expect(r?.inheritedFrom).toBe('cat-serveurs');
    expect(r?.sellerRatePercent).toBe(7);
  });

  it('CACHE-U08 — résolution globale', async () => {
    const { ctx, cats } = defaultScenario();
    const cache = makeCache(new FakeLoader(ctx, cats));
    await cache.warmup();
    const r = await cache.get('cat-globale');
    expect(r?.resolutionType).toBe('GLOBAL');
    expect(r?.source).toBe('global');
    expect(r?.sellerRatePercent).toBe(5);
  });

  it('CACHE-U09 — fallback mapping (legacy)', async () => {
    const { ctx, cats } = defaultScenario();
    const cache = makeCache(new FakeLoader(ctx, cats));
    await cache.warmup();
    const r = await cache.get('cat-legacy');
    expect(r?.source).toBe('mapping');
    expect(r?.sellerRatePercent).toBe(7);
  });

  it('CACHE-U10 — suppression de règle → rebuild → retour GLOBAL', async () => {
    const { ctx, cats } = defaultScenario();
    const loader = new FakeLoader(ctx, cats);
    const cache = makeCache(loader);
    await cache.warmup();
    expect((await cache.get('cat-serveurs'))?.resolutionType).toBe('EXACT');
    // règle Serveurs supprimée (direct vidé) → rebuild
    loader.ctx = buildCtx({ rules: [GLOBAL], categoriesCount: 4 });
    await cache.rebuild();
    expect((await cache.get('cat-serveurs'))?.resolutionType).toBe('GLOBAL');
  });

  it('CACHE-U11 — nouvelle règle → rebuild → résolution directe', async () => {
    const ctx = buildCtx({ rules: [GLOBAL], categoriesCount: 1 });
    const loader = new FakeLoader(ctx, [{ id: 'cat-x', label: 'X' }]);
    const cache = makeCache(loader);
    await cache.warmup();
    expect((await cache.get('cat-x'))?.resolutionType).toBe('GLOBAL');
    loader.ctx = buildCtx({ rules: [GLOBAL, SERVEURS], direct: [['cat-x', 2]], categoriesCount: 1 });
    await cache.rebuild();
    const r = await cache.get('cat-x');
    expect(r?.resolutionType).toBe('EXACT');
    expect(r?.source).toBe('direct');
  });

  it('CACHE-U12 — nouvelle catégorie → rebuild → présente dans le cache', async () => {
    const ctx = buildCtx({ rules: [GLOBAL], categoriesCount: 1 });
    const loader = new FakeLoader(ctx, [{ id: 'cat-a', label: 'A' }]);
    const cache = makeCache(loader);
    await cache.warmup();
    expect(cache.statistics().size).toBe(1);
    loader.cats = [{ id: 'cat-a', label: 'A' }, { id: 'cat-b', label: 'B' }];
    await cache.rebuild();
    expect(cache.statistics().size).toBe(2);
    expect((await cache.get('cat-b'))?.resolutionType).toBe('GLOBAL');
  });

  it('CACHE-U13 — modification parent → rebuild → héritage recalculé', async () => {
    const ctx = buildCtx({
      rules: [GLOBAL, SERVEURS], direct: [['p1', 2]],
      parents: [['child', 'p1'], ['p1', null]], categoriesCount: 2,
    });
    const loader = new FakeLoader(ctx, [{ id: 'child', label: 'C' }]);
    const cache = makeCache(loader);
    await cache.warmup();
    expect((await cache.get('child'))?.sellerRatePercent).toBe(7); // hérite p1 (Serveurs 7%)
    // le parent change vers p2 (sans règle) → GLOBAL
    loader.ctx = buildCtx({ rules: [GLOBAL, SERVEURS], direct: [['p1', 2]], parents: [['child', 'p2'], ['p2', null]] });
    await cache.rebuild();
    expect((await cache.get('child'))?.resolutionType).toBe('GLOBAL');
  });

  it('CACHE-U14 — migration UUID → rebuild → source=direct', async () => {
    const before = buildCtx({ rules: [GLOBAL, SERVEURS], mapping: [['cat-m', 2]], categoriesCount: 1 });
    const loader = new FakeLoader(before, [{ id: 'cat-m', label: 'M' }]);
    const cache = makeCache(loader);
    await cache.warmup();
    expect((await cache.get('cat-m'))?.source).toBe('mapping');
    loader.ctx = buildCtx({ rules: [GLOBAL, SERVEURS], direct: [['cat-m', 2]], categoriesCount: 1 });
    await cache.rebuild();
    expect((await cache.get('cat-m'))?.source).toBe('direct');
  });

  it('CACHE-U15 — thread-safety : warmups concurrents dédupliqués (1 seul load)', async () => {
    const { ctx, cats } = defaultScenario();
    const loader = new FakeLoader(ctx, cats);
    const cache = makeCache(loader);
    await Promise.all(Array.from({ length: 20 }, () => cache.warmup()));
    expect(loader.loadCalls).toBe(1); // déduplication
    expect(cache.statistics().size).toBe(4);
  });

  it('CACHE-U16 — statistics cohérentes (hitRate)', async () => {
    const { ctx, cats } = defaultScenario();
    const cache = makeCache(new FakeLoader(ctx, cats));
    await cache.warmup();
    await cache.get('cat-serveurs'); // hit
    await cache.get('cat-serveurs'); // hit
    await cache.get('inconnue'); // miss
    const s = cache.statistics();
    expect(s.hits).toBe(2);
    expect(s.misses).toBe(1);
    expect(s.hitRate).toBeCloseTo(66.67, 1);
  });

  it('CACHE-U17 — pas de fuite mémoire : la taille reste bornée après cycles', async () => {
    const { ctx, cats } = defaultScenario();
    const cache = makeCache(new FakeLoader(ctx, cats));
    for (let i = 0; i < 100; i++) {
      await cache.warmup();
      cache.invalidateAll();
    }
    await cache.warmup();
    expect(cache.statistics().size).toBe(4); // borné au nombre de catégories, aucune accumulation
  });

  it('CACHE-U18 — 100 000 résolutions (toutes en cache) sans dégradation', async () => {
    const { ctx, cats } = defaultScenario();
    const cache = makeCache(new FakeLoader(ctx, cats));
    await cache.warmup();
    const keys = cats.map((c) => c.id);
    for (let i = 0; i < 100_000; i++) {
      await cache.get(keys[i % keys.length]);
    }
    const s = cache.statistics();
    expect(s.hits).toBe(100_000);
    expect(s.misses).toBe(0);
  });

  it('CACHE-U19 — performance : 100 000 lectures en cache < 1500 ms', async () => {
    const { ctx, cats } = defaultScenario();
    const cache = makeCache(new FakeLoader(ctx, cats));
    await cache.warmup();
    const start = process.hrtime.bigint();
    for (let i = 0; i < 100_000; i++) await cache.get('cat-serveurs');
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    expect(ms).toBeLessThan(1500);
  });

  it('CACHE-U20 — diagnostics : partition exacte des résolutions', async () => {
    const { ctx, cats } = defaultScenario();
    const cache = makeCache(new FakeLoader(ctx, cats));
    await cache.warmup();
    const c = cache.resolutionCounts();
    expect(c.total).toBe(4);
    expect(c.direct).toBe(1); // cat-serveurs (EXACT direct)
    expect(c.parent).toBe(1); // cat-serveurs-sub (PARENT direct)
    expect(c.global).toBe(1); // cat-globale
    expect(c.mappingFallback).toBe(1); // cat-legacy
    expect(c.unresolved).toBe(0);
    expect(c.direct + c.parent + c.global + c.mappingFallback + c.unresolved).toBe(c.total);
    expect(c.mappingFallbackRate).toBeCloseTo(25, 3);
  });
});
