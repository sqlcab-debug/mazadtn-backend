import { FeatureDecisionService } from './feature-decision.service';
import { AudienceService } from './audience.service';
import { TrafficSplitterService } from './traffic-splitter.service';

/** G1.4A — Feature Decision (contrat consommateurs, déterministe, gaté). */
describe('G1.4A FeatureDecisionService', () => {
  function make(opts: { growth: boolean; platform: boolean; running?: any; assignment?: any; audiences?: any[]; variants?: any[]; internalTester?: boolean }) {
    const config = {
      isEnabled: jest.fn(async () => opts.growth),
      isExperimentsEnabled: jest.fn(async () => opts.platform),
      isInternalTester: jest.fn(async () => !!opts.internalTester),
    } as any;
    const writes: any[] = [];
    const ds = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        if (/FROM mazadtn\.growth_experiments\s+WHERE feature_key/i.test(sql)) return opts.running ? [opts.running] : [];
        if (/FROM mazadtn\.growth_experiment_assignments\s+WHERE experiment_id=\$1 AND subject_key/i.test(sql)) return opts.assignment ? [opts.assignment] : [];
        if (/FROM mazadtn\.growth_experiment_audiences/i.test(sql)) return opts.audiences ?? [];
        if (/FROM mazadtn\.growth_experiment_variants/i.test(sql)) return opts.variants ?? [];
        if (/INSERT INTO mazadtn\.growth_experiment_assignments/i.test(sql)) { writes.push(params); return []; }
        return [];
      }),
    } as any;
    return { svc: new FeatureDecisionService(ds, config, new AudienceService(), new TrafficSplitterService()), writes, ds };
  }

  it('growth OFF → control (growth_off)', async () => {
    const { svc } = make({ growth: false, platform: true });
    const d = await svc.decide('homepage_reco', { userId: 'u1' });
    expect(d.enabled).toBe(false);
    expect(d.variant).toBe('control');
    expect(d.reason).toBe('growth_off');
  });

  it('plateforme OFF → control (platform_off)', async () => {
    const { svc } = make({ growth: true, platform: false });
    const d = await svc.decide('homepage_reco', { userId: 'u1' });
    expect(d.reason).toBe('platform_off');
  });

  it('aucune expérience running → control', async () => {
    const { svc } = make({ growth: true, platform: true, running: null });
    const d = await svc.decide('homepage_reco', { userId: 'u1' });
    expect(d.reason).toBe('no_running_experiment');
  });

  it('running + audience OK + trafic 100 % → assigne une variante et persiste', async () => {
    const { svc, writes } = make({
      growth: true, platform: true,
      running: { id: 'e1', key: 'exp1', traffic_percent: 100, default_variant: 'control' },
      audiences: [{ audience_type: 'all' }],
      variants: [{ key: 'control', weight: 0 }, { key: 'treatment', weight: 100 }],
    });
    const d = await svc.decide('homepage_reco', { userId: 'u1' });
    expect(d.experimentKey).toBe('exp1');
    expect(d.variant).toBe('treatment');
    expect(d.enabled).toBe(true);
    expect(writes.length).toBe(1);
  });

  it('affectation en cache → réutilisée (stabilité)', async () => {
    const { svc } = make({
      growth: true, platform: true,
      running: { id: 'e1', key: 'exp1', traffic_percent: 100, default_variant: 'control' },
      assignment: { variant_key: 'treatment', in_traffic: true },
    });
    const d = await svc.decide('homepage_reco', { userId: 'u1' });
    expect(d.reason).toBe('assigned_cached');
    expect(d.variant).toBe('treatment');
    expect(d.enabled).toBe(true);
  });

  it('hors trafic (0 %) → control (out_of_traffic)', async () => {
    const { svc } = make({
      growth: true, platform: true,
      running: { id: 'e1', key: 'exp1', traffic_percent: 0, default_variant: 'control' },
      audiences: [{ audience_type: 'all' }],
    });
    const d = await svc.decide('homepage_reco', { userId: 'u1' });
    expect(d.reason).toBe('out_of_traffic');
    expect(d.enabled).toBe(false);
  });

  it('audience exclue → control (audience_excluded)', async () => {
    const { svc } = make({
      growth: true, platform: true,
      running: { id: 'e1', key: 'exp1', traffic_percent: 100, default_variant: 'control' },
      audiences: [{ audience_type: 'anonymous' }],
    });
    const d = await svc.decide('homepage_reco', { userId: 'u1' }); // a un userId → pas anonyme
    expect(d.reason).toBe('audience_excluded');
  });

  it('G2.3 whitelist — testeur interne + rollout 0 % → treatment (internal_tester), aucun autre user', async () => {
    const { svc } = make({
      growth: true, platform: true, internalTester: true,
      running: { id: 'e1', key: 'exp1', traffic_percent: 0, default_variant: 'control' },
      variants: [{ key: 'control', weight: 50, is_control: true }, { key: 'treatment', weight: 50, is_control: false }],
    });
    const d = await svc.decide('homepage_reco', { userId: 'tester1' });
    expect(d.reason).toBe('internal_tester');
    expect(d.variant).toBe('treatment');
    expect(d.enabled).toBe(true);
    expect(d.experimentKey).toBe('exp1');
  });

  it('G2.3 whitelist — NON testeur + rollout 0 % → control (out_of_traffic), reste invisible', async () => {
    const { svc } = make({
      growth: true, platform: true, internalTester: false,
      running: { id: 'e1', key: 'exp1', traffic_percent: 0, default_variant: 'control' },
      audiences: [{ audience_type: 'all' }],
      variants: [{ key: 'control', weight: 50, is_control: true }, { key: 'treatment', weight: 50, is_control: false }],
    });
    const d = await svc.decide('homepage_reco', { userId: 'public1' });
    expect(d.reason).toBe('out_of_traffic');
    expect(d.enabled).toBe(false);
  });
});
