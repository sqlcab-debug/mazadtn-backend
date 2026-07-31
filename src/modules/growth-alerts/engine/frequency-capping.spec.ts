import { FrequencyCappingService } from './frequency-capping.service';
import { FrequencyWindow } from '../growth-alerts.constants';

/** G1.1 — Frequency capping (buckets + décision). */
describe('G1.1 FrequencyCappingService', () => {
  const day = new Date('2026-07-08T14:30:00.000Z');

  it('bucketKey déterministe par fenêtre', () => {
    expect(FrequencyCappingService.bucketKey(FrequencyWindow.HOUR, day)).toBe('2026070814');
    expect(FrequencyCappingService.bucketKey(FrequencyWindow.DAY, day)).toBe('20260708');
    expect(FrequencyCappingService.bucketKey(FrequencyWindow.MONTH, day)).toBe('202607');
    expect(FrequencyCappingService.bucketKey(FrequencyWindow.WEEK, day)).toMatch(/^2026W\d{2}$/);
  });

  function svc(counts: Record<string, number>) {
    const ds = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        if (/growth_preferences/i.test(sql)) return [];
        if (/SELECT count FROM mazadtn\.growth_alert_frequency/i.test(sql)) {
          const window = params[1];
          return [{ count: counts[window] ?? 0 }];
        }
        return [];
      }),
    } as any;
    return { svc: new FrequencyCappingService(ds), ds };
  }

  it('allowed quand tous les compteurs sont sous le cap', async () => {
    const { svc: s } = svc({ hour: 0, day: 0, week: 0, month: 0 });
    const d = await s.check('u1', day);
    expect(d.allowed).toBe(true);
    expect(d.exceeded).toHaveLength(0);
  });

  it('bloque quand un compteur atteint le cap (defaut hour=3)', async () => {
    const { svc: s } = svc({ hour: 3, day: 0, week: 0, month: 0 });
    const d = await s.check('u1', day);
    expect(d.allowed).toBe(false);
    expect(d.exceeded).toContain(FrequencyWindow.HOUR);
  });

  it('increment upsert les 4 fenêtres', async () => {
    const { svc: s, ds } = svc({});
    await s.increment('u1', day);
    const upserts = (ds.query as jest.Mock).mock.calls.filter((c) => /INSERT INTO mazadtn\.growth_alert_frequency/i.test(c[0]));
    expect(upserts).toHaveLength(4);
  });
});
