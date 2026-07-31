import { OperationsService } from './operations.service';

/** G3.0 — OperationsService : KPI, mode, canary readiness (Phases 3/5/7). */
describe('G3.0 OperationsService', () => {
  function make(opts: {
    tele?: any; hist?: any; reco?: any; seg?: any; perf?: any;
    items?: any[]; placementErrors?: number; policy?: any;
  }) {
    const ds = {
      query: jest.fn(async (sql: string) => {
        if (/growth_placement_telemetry/i.test(sql) && /AVG\(dwell_ms\)/i.test(sql)) return [opts.tele ?? {}];
        if (/growth_placement_history/i.test(sql) && /decision='shown'/i.test(sql)) return [opts.hist ?? {}];
        if (/growth_recommendation_history/i.test(sql) && /computes/i.test(sql)) return [opts.reco ?? {}];
        if (/growth_user_segments/i.test(sql)) return [opts.seg ?? {}];
        if (/AVG\(compute_ms\) AS avg_ms/i.test(sql)) return [opts.perf ?? {}];
        return [];
      }),
    } as any;
    const config = {
      isEnabled: jest.fn(async () => true),
      isPlacementsEnabled: jest.fn(async () => true),
      isRecommendationsEnabled: jest.fn(async () => true),
      isInterestsEnabled: jest.fn(async () => true),
      isExperimentsEnabled: jest.fn(async () => true),
    } as any;
    const policy = { current: jest.fn(async () => opts.policy ?? { policy: 'INTERNAL_ONLY', publicExposed: false }) } as any;
    const readiness = { items: jest.fn(async () => opts.items ?? []) } as any;
    const placement = { getStats: jest.fn(() => ({ errors: opts.placementErrors ?? 0 })) } as any;
    return new OperationsService(ds, config, policy, readiness, placement);
  }

  it('kpis — CTR / conversion / couverture calculés correctement', async () => {
    const svc = make({
      tele: { impressions: '100', clicks: '10', impressed_users: '50', clicker_users: '8', avg_dwell_ms: '2000', avg_latency_ms: '30' },
      hist: { shown: '80', fallback: '20', disabled: '0', internal_users: '5', avg_compute_ms: '12', items_served: '600' },
      reco: { computes: '40', avg_results: '8', avg_reco_ms: '15' },
      seg: { segments: '6' },
    });
    const k = await svc.kpis(7);
    expect(k.impressions).toBe(100);
    expect(k.clicks).toBe(10);
    expect(k.ctr).toBeCloseTo(0.1, 5);
    expect(k.conversion).toBeCloseTo(8 / 50, 5);
    expect(k.coverage).toBeCloseTo(80 / 100, 5);
    expect(k.internalUsersActive).toBe(5);
    expect(k.avgTimeMs).toBe(2000);
    expect(k.avgLatencyMs).toBe(30);
    expect(k.segments).toBe(6);
    expect(k.recommendations).toBe(40);
  });

  it('kpis — aucune donnée → 0 partout, aucune division par zéro', async () => {
    const svc = make({});
    const k = await svc.kpis();
    expect(k.ctr).toBe(0);
    expect(k.conversion).toBe(0);
    expect(k.coverage).toBe(0);
    expect(k.internalUsersActive).toBe(0);
  });

  it('overview — expose le mode courant (INTERNAL_ONLY) + flags', async () => {
    const svc = make({ policy: { policy: 'INTERNAL_ONLY', publicExposed: false } });
    const o = await svc.overview();
    expect(o.mode).toBe('INTERNAL_ONLY');
    expect(o.publicExposed).toBe(false);
    expect(o.flags['growth.enabled']).toBe(true);
    expect(o.flags['growth.experiments.enabled']).toBe(true);
  });

  it('canaryReadiness — 7 axes, verdict GO_WITH_RESERVES si un WARNING', async () => {
    const svc = make({
      items: [
        { key: 'recommendations', status: 'READY', note: 'ok' },
        { key: 'cache', status: 'READY', note: 'ok' },
        { key: 'homepage', status: 'READY', note: 'ok' },
        { key: 'placement', status: 'READY', note: 'ok' },
        { key: 'telemetry', status: 'READY', note: 'ok' },
        { key: 'feature_flags', status: 'READY', note: 'ok' },
        { key: 'experiments', status: 'WARNING', note: 'exp' },
        { key: 'seo', status: 'READY', note: 'ok' },
      ],
      perf: { avg_ms: '10', max_ms: '40' },
    });
    const c = await svc.canaryReadiness();
    expect(c.axes).toHaveLength(7);
    expect(c.axes.map((a: any) => a.axis)).toEqual([
      'Recommendations', 'Homepage', 'Placement', 'Telemetry', 'Feature Flags', 'SEO', 'Performance',
    ]);
    // Feature Flags agrège feature_flags(READY)+experiments(WARNING) → WARNING
    expect(c.axes.find((a: any) => a.axis === 'Feature Flags').status).toBe('WARNING');
    expect(c.verdict).toBe('GO_WITH_RESERVES');
  });

  it('canaryReadiness — Performance WARNING si latence max > 1500 ms', async () => {
    const svc = make({
      items: [{ key: 'recommendations', status: 'READY', note: '' }],
      perf: { avg_ms: '900', max_ms: '2200' },
    });
    const c = await svc.canaryReadiness();
    expect(c.axes.find((a: any) => a.axis === 'Performance').status).toBe('WARNING');
  });
});
