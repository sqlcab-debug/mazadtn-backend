import { RollbackDrillService } from './rollback-drill.service';

/** G2.3 — RollbackDrillService : activation ↔ rollback chronométré, isolé (Phase 8). */
describe('G2.3 RollbackDrillService', () => {
  function make(opts: { seedExists: boolean }) {
    const updates: any[] = [];
    const ds = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        if (/SELECT 1 FROM mazadtn\.growth_experiments WHERE key/i.test(sql)) return opts.seedExists ? [{ '?column?': 1 }] : [];
        if (/UPDATE mazadtn\.growth_experiments/i.test(sql)) { updates.push(params); return []; }
        return [];
      }),
    } as any;
    // decide() renvoie le comportement attendu selon l'état posé par setState (piloté par updates).
    const feature = {
      decide: jest.fn(async (key: string) => {
        const last = updates[updates.length - 1];
        const status = last?.[1];
        if (status === 'running') return { feature: key, enabled: true, variant: 'treatment', experimentKey: key, reason: 'assigned', shadow: true };
        return { feature: key, enabled: false, variant: 'control', experimentKey: null, reason: 'no_running_experiment', shadow: true };
      }),
    } as any;
    const governance = { record: jest.fn(async () => undefined) } as any;
    return { svc: new RollbackDrillService(ds, feature, governance), updates, governance };
  }

  it('seed absent → error drill_experiment_missing (ne touche rien)', async () => {
    const { svc } = make({ seedExists: false });
    const r = await svc.run(2);
    expect(r.error).toBe('drill_experiment_missing');
  });

  it('2 cycles → activation + rollback confirmés, toujours remis en draft', async () => {
    const { svc, updates, governance } = make({ seedExists: true });
    const r = await svc.run(2);
    expect(r.summary.cycles).toBe(2);
    expect(r.summary.allRolledBack).toBe(true);
    expect(r.summary.under30s).toBe(true);
    // Le dernier UPDATE doit remettre l'expérience en draft/0 % (finally).
    const last = updates[updates.length - 1];
    expect(last[1]).toBe('draft');
    expect(last[2]).toBe(0);
    expect(governance.record).toHaveBeenCalledWith('rollback_drill', expect.anything(), 'readiness_drill', expect.anything());
  });

  it('cycles bornés à [1,5]', async () => {
    const { svc } = make({ seedExists: true });
    const r = await svc.run(99);
    expect(r.summary.cycles).toBe(5);
  });

  it('rollback < 30 s (objectif Phase 8)', async () => {
    const { svc } = make({ seedExists: true });
    const r = await svc.run(1);
    expect(r.summary.maxRollbackMs).toBeLessThan(30000);
  });
});
