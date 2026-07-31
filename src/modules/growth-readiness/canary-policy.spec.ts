import { CanaryPolicyService, CanaryPolicy } from './canary-policy.service';

/** G2.3 — CanaryPolicyService : le moteur sait dans quel mode il fonctionne (Phase 3). */
describe('G2.3 CanaryPolicyService', () => {
  function make(opts: {
    enabled: boolean; placements: boolean; experiments: boolean;
    testers?: string[]; experiment?: { key: string; status: string; traffic_percent: number } | null;
  }) {
    const config = {
      isEnabled: jest.fn(async () => opts.enabled),
      isPlacementsEnabled: jest.fn(async () => opts.placements),
      isExperimentsEnabled: jest.fn(async () => opts.experiments),
      internalTesters: jest.fn(async () => opts.testers ?? []),
    } as any;
    const ds = {
      query: jest.fn(async () => (opts.experiment ? [opts.experiment] : [])),
    } as any;
    return new CanaryPolicyService(ds, config);
  }

  it('tout OFF + pas de whitelist → OFF, public non exposé', async () => {
    const svc = make({ enabled: false, placements: false, experiments: false });
    const r = await svc.current();
    expect(r.policy).toBe(CanaryPolicy.OFF);
    expect(r.publicExposed).toBe(false);
  });

  it('whitelist active + expérience running 0 % → INTERNAL_ONLY, public NON exposé', async () => {
    const svc = make({
      enabled: false, placements: false, experiments: false,
      testers: ['tester@mazadtn.com'],
      experiment: { key: 'homepage_recommended', status: 'running', traffic_percent: 0 },
    });
    const r = await svc.current();
    expect(r.policy).toBe(CanaryPolicy.INTERNAL_ONLY);
    expect(r.publicExposed).toBe(false);
    expect(r.whitelist.active).toBe(true);
  });

  it('tout ON + running 1 % → CANARY_1_PERCENT, public exposé', async () => {
    const svc = make({
      enabled: true, placements: true, experiments: true,
      experiment: { key: 'homepage_recommended', status: 'running', traffic_percent: 1 },
    });
    const r = await svc.current();
    expect(r.policy).toBe(CanaryPolicy.CANARY_1_PERCENT);
    expect(r.publicExposed).toBe(true);
  });

  it('tout ON + running 5 % / 10 % / 100 %', async () => {
    for (const [t, p] of [[5, CanaryPolicy.CANARY_5_PERCENT], [10, CanaryPolicy.CANARY_10_PERCENT], [100, CanaryPolicy.GENERAL_AVAILABILITY]] as const) {
      const svc = make({
        enabled: true, placements: true, experiments: true,
        experiment: { key: 'homepage_recommended', status: 'running', traffic_percent: t as number },
      });
      const r = await svc.current();
      expect(r.policy).toBe(p);
      expect(r.publicExposed).toBe(true);
    }
  });

  it('tout ON + running 3 % (atypique) → CANARY_CUSTOM', async () => {
    const svc = make({
      enabled: true, placements: true, experiments: true,
      experiment: { key: 'homepage_recommended', status: 'running', traffic_percent: 3 },
    });
    const r = await svc.current();
    expect(r.policy).toBe(CanaryPolicy.CANARY_CUSTOM);
  });

  it('list() → référentiel complet des politiques', () => {
    const svc = make({ enabled: false, placements: false, experiments: false });
    const list = svc.list();
    expect(list.map((p) => p.policy)).toEqual(
      expect.arrayContaining([CanaryPolicy.OFF, CanaryPolicy.INTERNAL_ONLY, CanaryPolicy.GENERAL_AVAILABILITY]),
    );
    expect(list.every((p) => typeof p.description === 'string' && p.description.length > 0)).toBe(true);
  });
});
