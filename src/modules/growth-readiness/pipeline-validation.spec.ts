import { PipelineValidationService } from './pipeline-validation.service';

/** G2.3 — PipelineValidationService : 8 étapes chronométrées (Phase 4). */
describe('G2.3 PipelineValidationService', () => {
  function make(opts?: { placementThrows?: boolean }) {
    const config = {
      isEnabled: jest.fn(async () => false),
      isPlacementsEnabled: jest.fn(async () => false),
    } as any;
    const ds = { query: jest.fn(async () => [{ n: '3' }]) } as any;
    const feature = {
      decide: jest.fn(async () => ({ enabled: false, variant: 'control', reason: 'growth_off' })),
    } as any;
    const placement = {
      resolve: jest.fn(async () => {
        if (opts?.placementThrows) throw new Error('boom');
        return { disabled: true, decision: 'control', items: [] };
      }),
    } as any;
    const reco = { recommendAnonymous: jest.fn(async () => ({ items: [], disabled: true })) } as any;
    return new PipelineValidationService(ds, config, feature, placement, reco);
  }

  it('valide 8 étapes, toutes OK avec latence mesurée', async () => {
    const svc = make();
    const r = await svc.validate();
    expect(r.stagesCount).toBe(8);
    expect(r.allOk).toBe(true);
    expect(r.stages.map((s: any) => s.stage)).toEqual([
      'config_gate', 'feature_decision', 'placement_engine', 'recommendation_core',
      'interest_graph', 'fallback_catalog', 'telemetry', 'dashboard',
    ]);
    expect(r.stages.every((s: any) => typeof s.latencyMs === 'number' && s.latencyMs >= 0)).toBe(true);
    expect(r.maxMs).toBeGreaterThanOrEqual(0);
  });

  it('une étape qui lève → ok=false pour cette étape, allOk=false, jamais d\'exception', async () => {
    const svc = make({ placementThrows: true });
    const r = await svc.validate();
    const placement = r.stages.find((s: any) => s.stage === 'placement_engine');
    expect(placement.ok).toBe(false);
    expect(placement.error).toBe('boom');
    expect(r.allOk).toBe(false);
  });
});
