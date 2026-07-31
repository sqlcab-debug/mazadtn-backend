import { InterestScoreService } from './interest-score.service';
import { InterestDecayService } from './interest-decay.service';
import { InterestDimension } from '../growth-interests.constants';
import type { SignalExtraction } from './interest-signal.service';

/** G1.2A — Score Engine (ingestion shadow + reproductibilité). */
describe('G1.2A InterestScoreService', () => {
  function make() {
    const queries: Array<{ sql: string; params: any[] }> = [];
    const ds = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        queries.push({ sql, params });
        if (/SELECT score, last_event_at/i.test(sql)) return []; // pas de score précédent
        if (/COUNT\(\*\)::int AS n/i.test(sql)) return [{ n: 1, last: new Date('2026-07-08T10:00:00Z').toISOString() }];
        if (/ORDER BY score_0_100 DESC/i.test(sql)) return []; // top() vides
        if (/growth_interest_events WHERE user_id=\$1 ORDER BY occurred_at/i.test(sql)) {
          return [
            { dimension: 'category', key: 'c1', weight: 5, confidence: 1, occurred_at: '2026-07-01T00:00:00Z' },
            { dimension: 'category', key: 'c1', weight: 5, confidence: 1, occurred_at: '2026-07-08T00:00:00Z' },
          ];
        }
        return [];
      }),
    } as any;
    const weights = { param: jest.fn(async (_k: string, def: number) => def) } as any;
    const segments = { enrich: jest.fn(async () => []) } as any;
    const svc = new InterestScoreService(ds, new InterestDecayService(), weights, segments);
    return { svc, ds, segments, queries };
  }

  const extraction = (): SignalExtraction => ({
    userId: 'U1',
    occurredAt: new Date('2026-07-08T12:00:00Z'),
    signals: [{ dimension: InterestDimension.CATEGORY, key: 'c1', source: 'bid.placed', weight: 5, confidence: 1 }],
  });

  it('ingest : journalise event + upsert score + history + profil + enrich segments', async () => {
    const { svc, segments, queries } = make();
    await svc.ingest(extraction());
    expect(queries.some((q) => /INSERT INTO mazadtn\.growth_interest_events/i.test(q.sql))).toBe(true);
    expect(queries.some((q) => /INSERT INTO mazadtn\.growth_interest_scores/i.test(q.sql))).toBe(true);
    expect(queries.some((q) => /INSERT INTO mazadtn\.growth_interest_history/i.test(q.sql))).toBe(true);
    expect(queries.some((q) => /INSERT INTO mazadtn\.growth_interest_profiles/i.test(q.sql))).toBe(true);
    expect(segments.enrich).toHaveBeenCalledWith('U1', expect.any(Object));
    expect(svc.getStats().signals).toBe(1);
  });

  it('extraction sans signal (onboarding) → crée quand même le profil', async () => {
    const { svc, queries } = make();
    await svc.ingest({ userId: 'U2', occurredAt: new Date(), signals: [] });
    expect(queries.some((q) => /INSERT INTO mazadtn\.growth_interest_profiles/i.test(q.sql))).toBe(true);
  });

  it('recalculateUser : reproductible (rejoue les événements dans l’ordre)', async () => {
    const { svc } = make();
    const r1 = await svc.recalculateUser('U1');
    const r2 = await svc.recalculateUser('U1');
    expect(r1.scores).toBe(r2.scores);
    expect(r1.scores).toBe(1); // une seule clé (category|c1)
  });

  it('ne lève jamais si une écriture échoue', async () => {
    const { svc, ds } = make();
    (ds.query as jest.Mock).mockRejectedValueOnce(new Error('db down'));
    await expect(svc.ingest(extraction())).resolves.toBeUndefined();
    expect(svc.getStats().errors).toBe(1);
  });
});
