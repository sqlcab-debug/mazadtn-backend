import { GuardrailsService } from './guardrails.service';

/** G1.4A — Guard Rails (seuils + rollback automatique). */
describe('G1.4A GuardrailsService', () => {
  function make(rails: any[], latest: Record<string, number>) {
    const ds = {
      query: jest.fn(async (sql: string) => {
        if (/FROM mazadtn\.growth_experiment_guardrails WHERE experiment_id/i.test(sql)) return rails;
        return [];
      }),
    } as any;
    const experiments = { rollback: jest.fn(async () => ({ rolledBack: true })), pause: jest.fn(async () => ({})) } as any;
    const metrics = { latestValue: jest.fn(async (_id: string, key: string) => latest[key] ?? null) } as any;
    return { svc: new GuardrailsService(ds, experiments, metrics), experiments };
  }

  it('isBreached : above / below', () => {
    const { svc } = make([], {});
    expect(svc.isBreached(0.2, 0.1, 'above')).toBe(true);
    expect(svc.isBreached(0.05, 0.1, 'above')).toBe(false);
    expect(svc.isBreached(0.05, 0.1, 'below')).toBe(true);
    expect(svc.isBreached(0.2, 0.1, 'below')).toBe(false);
  });

  it('seuil dépassé + action rollback → rollback automatique', async () => {
    const { svc, experiments } = make(
      [{ id: 'g1', metric_key: 'error_rate', threshold: 0.1, direction: 'above', action: 'rollback' }],
      { error_rate: 0.3 });
    const r = await svc.evaluate('e1', 'admin');
    expect(r.breaches.length).toBe(1);
    expect(r.action).toBe('rollback');
    expect(experiments.rollback).toHaveBeenCalled();
  });

  it('seuil non dépassé → aucune action', async () => {
    const { svc, experiments } = make(
      [{ id: 'g1', metric_key: 'error_rate', threshold: 0.5, direction: 'above', action: 'rollback' }],
      { error_rate: 0.1 });
    const r = await svc.evaluate('e1');
    expect(r.breaches.length).toBe(0);
    expect(r.action).toBeNull();
    expect(experiments.rollback).not.toHaveBeenCalled();
  });

  it('métrique absente → ignorée', async () => {
    const { svc } = make(
      [{ id: 'g1', metric_key: 'ctr', threshold: 0.1, direction: 'below', action: 'pause' }], {});
    const r = await svc.evaluate('e1');
    expect(r.breaches.length).toBe(0);
  });

  it('ne lève jamais', async () => {
    const ds = { query: jest.fn(async () => { throw new Error('db down'); }) } as any;
    const svc = new GuardrailsService(ds, {} as any, { latestValue: jest.fn() } as any);
    await expect(svc.evaluate('e1')).resolves.toEqual({ breaches: [], action: null });
  });
});
