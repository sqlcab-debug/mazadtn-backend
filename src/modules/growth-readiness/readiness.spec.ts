import { ReadinessService } from './readiness.service';

/** G2.3 — ReadinessService : matrice READY/WARNING/BLOCKED + verdict (Phases 6-7). */
describe('G2.3 ReadinessService', () => {
  function make(opts: { tablesExist: boolean; redis: boolean; workers: boolean; drillSeed?: boolean }) {
    const config = {
      redisConfiguredAtBoot: opts.redis,
      workersEnabledAtBoot: opts.workers,
    } as any;
    const ds = {
      query: jest.fn(async (sql: string) => {
        if (/homepage_recommended/i.test(sql)) return opts.drillSeed === false ? [] : [{ '?column?': 1 }];
        if (/COUNT\(\*\)/i.test(sql)) return opts.tablesExist ? [{ n: '2' }] : Promise.reject(new Error('no table'));
        return [];
      }),
    } as any;
    return new ReadinessService(ds, config);
  }

  it('tables OK + Redis/Workers OK + seed présent → tout READY → GO', async () => {
    const svc = make({ tablesExist: true, redis: true, workers: true });
    const r = await svc.report();
    expect(r.summary.blocked).toBe(0);
    expect(r.summary.warning).toBe(0);
    expect(r.verdict).toBe('GO');
  });

  it('Redis + Workers non provisionnés → 2 WARNING → GO_WITH_RESERVES', async () => {
    const svc = make({ tablesExist: true, redis: false, workers: false });
    const r = await svc.report();
    expect(r.summary.blocked).toBe(0);
    expect(r.summary.warning).toBeGreaterThanOrEqual(2);
    expect(r.verdict).toBe('GO_WITH_RESERVES');
    const redis = r.items.find((i: any) => i.key === 'redis');
    expect(redis.status).toBe('WARNING');
    expect(redis.blocking).toBe(false);
  });

  it('tables absentes (placement/experiments) → BLOCKED → NO_GO', async () => {
    const svc = make({ tablesExist: false, redis: true, workers: true, drillSeed: false });
    const r = await svc.report();
    expect(r.summary.blocked).toBeGreaterThan(0);
    expect(r.verdict).toBe('NO_GO');
  });

  it('checklist() — allChecked=false quand un item BLOCKED', async () => {
    const svc = make({ tablesExist: false, redis: true, workers: true, drillSeed: false });
    const c = await svc.checklist();
    expect(c.allChecked).toBe(false);
    expect(c.canProceedToCanary).toBe(false);
  });

  it('checklist() — WARNING ne bloque PAS la case (cochée)', async () => {
    const svc = make({ tablesExist: true, redis: false, workers: false });
    const c = await svc.checklist();
    // WARNING → checked=true (non bloquant), donc allChecked reste true
    expect(c.allChecked).toBe(true);
    expect(c.canProceedToCanary).toBe(true);
  });

  it('ne lève jamais (tableRows renvoie -1 si la table manque)', async () => {
    const svc = make({ tablesExist: false, redis: true, workers: true });
    await expect(svc.items()).resolves.toBeInstanceOf(Array);
  });
});
