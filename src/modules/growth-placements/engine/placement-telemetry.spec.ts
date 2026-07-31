import { PlacementTelemetryService } from './placement-telemetry.service';

/** G2.2 — Télémétrie du placement homepage (gated, sanitizée). */
describe('G2.2 PlacementTelemetryService', () => {
  function make(enabled: boolean, summaryRow?: any) {
    const inserts: any[] = [];
    const ds = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        if (/INSERT INTO mazadtn\.growth_placement_telemetry/i.test(sql)) { inserts.push(params); return []; }
        if (/COUNT\(\*\) FILTER \(WHERE event_type='impression'\)/i.test(sql)) return [summaryRow ?? {}];
        if (/GROUP BY event_type/i.test(sql)) return [{ event_type: 'impression', n: 10 }];
        return [];
      }),
    } as any;
    const config = {
      isEnabled: jest.fn(async () => enabled),
      isPlacementsEnabled: jest.fn(async () => enabled),
    } as any;
    return { svc: new PlacementTelemetryService(ds, config), inserts };
  }

  it('gate OFF → non enregistré (aucune écriture)', async () => {
    const { svc, inserts } = make(false);
    const r = await svc.record('anon', { placementKey: 'homepage.recommended', eventType: 'impression' });
    expect(r.recorded).toBe(false);
    expect(inserts).toHaveLength(0);
  });

  it('événement valide (ON) → enregistré', async () => {
    const { svc, inserts } = make(true);
    const r = await svc.record('u1', { placementKey: 'homepage.recommended', eventType: 'click', itemId: '11111111-1111-1111-1111-111111111111', position: 2 });
    expect(r.recorded).toBe(true);
    expect(inserts).toHaveLength(1);
    expect(inserts[0][2]).toBe('click');
  });

  it('type invalide → non enregistré', async () => {
    const { svc } = make(true);
    const r = await svc.record('u1', { placementKey: 'homepage.recommended', eventType: 'hack' });
    expect(r.recorded).toBe(false);
  });

  it('itemId non-UUID → mis à null (sanitisation)', async () => {
    const { svc, inserts } = make(true);
    await svc.record('u1', { placementKey: 'homepage.recommended', eventType: 'click', itemId: 'not-a-uuid' });
    expect(inserts[0][4]).toBeNull();
  });

  it('summary calcule le CTR', async () => {
    const { svc } = make(true, { impressions: 100, clicks: 5, fallback: 2, users: 40, avg_latency: 30, avg_dwell: 1200 });
    const s = await svc.summary('homepage.recommended');
    expect(s.impressions).toBe(100);
    expect(s.clicks).toBe(5);
    expect(s.ctr).toBeCloseTo(0.05, 4);
    expect(s.avgLatencyMs).toBe(30);
  });
});
