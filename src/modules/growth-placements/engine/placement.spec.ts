import { PlacementService } from './placement.service';
import { PlacementDecision } from '../growth-placements.constants';

/** G2.1 — Placement Engine (gate + FeatureDecision + reco + fallback). */
describe('G2.1 PlacementService', () => {
  function make(opts: {
    platform: boolean; featureEnabled: boolean; featureVariant?: string;
    recoItems?: any[]; fallbackItems?: any[];
  }) {
    const config = {
      isEnabled: jest.fn(async () => opts.platform),
      isPlacementsEnabled: jest.fn(async () => opts.platform),
    } as any;
    const feature = {
      decide: jest.fn(async () => ({
        feature: 'homepage_recommended', enabled: opts.featureEnabled,
        variant: opts.featureVariant || (opts.featureEnabled ? 'treatment' : 'control'),
        experimentKey: opts.featureEnabled ? 'exp1' : null, reason: opts.featureEnabled ? 'assigned' : 'platform_off', shadow: true,
      })),
    } as any;
    const reco = {
      recommend: jest.fn(async () => ({ items: opts.recoItems ?? [] })),
      recommendAnonymous: jest.fn(async () => ({ items: opts.recoItems ?? [] })),
    } as any;
    const fallback = {
      resolve: jest.fn(async () => ({ items: opts.fallbackItems ?? [], source: 'catalog' })),
    } as any;
    const ds = { query: jest.fn(async (sql: string) => {
      if (/FROM mazadtn\.growth_placements WHERE enabled/i.test(sql)) return []; // → défauts constants
      if (/growth_placement_rules/i.test(sql)) return [];
      return [];
    }) } as any;
    return { svc: new PlacementService(ds, config, feature, reco, fallback), feature, reco, fallback };
  }

  it('plateforme OFF → disabled, aucun item (aucun affichage)', async () => {
    const { svc, feature } = make({ platform: false, featureEnabled: true });
    const r = await svc.resolve('homepage.recommended', {});
    expect(r.disabled).toBe(true);
    expect(r.decision).toBe(PlacementDecision.DISABLED);
    expect(r.items).toHaveLength(0);
    expect(r.reason).toBe('platform_off');
    expect(feature.decide).not.toHaveBeenCalled(); // court-circuit avant FeatureDecision
  });

  it('feature en control → disabled (aucun changement visuel)', async () => {
    const { svc } = make({ platform: true, featureEnabled: false });
    const r = await svc.resolve('homepage.recommended', { userId: 'u1' });
    expect(r.disabled).toBe(true);
    expect(r.variant).toBe('control');
    expect(r.reason).toContain('feature_');
    expect(r.items).toHaveLength(0);
  });

  it('feature ON + recommandations → SHOWN', async () => {
    const { svc } = make({ platform: true, featureEnabled: true, recoItems: [{ lotId: 'L1', score: 90 }, { lotId: 'L2', score: 80 }] });
    const r = await svc.resolve('homepage.recommended', { userId: 'u1' });
    expect(r.disabled).toBe(false);
    expect(r.decision).toBe(PlacementDecision.SHOWN);
    expect(r.source).toBe('reco');
    expect(r.items.length).toBe(2);
    expect(r.items[0].itemType).toBe('lot');
  });

  it('feature ON mais reco vide → FALLBACK', async () => {
    const { svc, fallback } = make({ platform: true, featureEnabled: true, recoItems: [], fallbackItems: [{ itemType: 'lot', id: 'F1' }] });
    const r = await svc.resolve('homepage.recommended', {});
    expect(r.decision).toBe(PlacementDecision.FALLBACK);
    expect(r.source).toBe('catalog');
    expect(fallback.resolve).toHaveBeenCalled();
    expect(r.items.length).toBe(1);
  });

  it('placement inconnu → disabled', async () => {
    const { svc } = make({ platform: true, featureEnabled: true });
    const r = await svc.resolve('does.not.exist', {});
    expect(r.disabled).toBe(true);
    expect(r.reason).toBe('unknown_placement');
  });

  it('resolveHomepage → tous les placements homepage', async () => {
    const { svc } = make({ platform: false, featureEnabled: true });
    const r = await svc.resolveHomepage({});
    expect(Object.keys(r)).toContain('homepage.hero');
    expect(Object.keys(r)).toContain('homepage.recommended');
    expect(r['homepage.hero'].disabled).toBe(true);
  });

  it('ne lève jamais si une dépendance échoue', async () => {
    const { svc, reco } = make({ platform: true, featureEnabled: true });
    (reco.recommendAnonymous as jest.Mock).mockRejectedValueOnce(new Error('boom'));
    const r = await svc.resolve('homepage.recommended', {});
    // reco échoue → items vide → fallback (pas d'exception)
    expect(r.disabled).toBe(false);
  });
});
