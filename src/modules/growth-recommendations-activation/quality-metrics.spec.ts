import { QualityMetricsService } from './quality-metrics.service';
import { QUALITY_METRICS } from './activation.constants';

/** G1.3 — Métriques qualité (calcul + persistance). */
describe('G1.3 QualityMetricsService', () => {
  function make() {
    const inserts: any[] = [];
    const ds = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        if (/INSERT INTO mazadtn\.growth_recommendation_quality_metrics/i.test(sql)) { inserts.push(params); return []; }
        // Toutes les requêtes scalaires renvoient une valeur factice.
        return [{ v: 0.5 }];
      }),
    } as any;
    return { svc: new QualityMetricsService(ds), ds, inserts };
  }

  it('compute : retourne les 8 métriques et les persiste', async () => {
    const { svc, inserts } = make();
    const m = await svc.compute();
    for (const key of QUALITY_METRICS) {
      expect(m).toHaveProperty(key);
      expect(typeof m[key]).toBe('number');
    }
    // Une ligne persistée par métrique.
    expect(inserts.length).toBe(QUALITY_METRICS.length);
  });

  it('ne lève jamais si une requête échoue (retombe sur 0)', async () => {
    const ds = { query: jest.fn(async () => { throw new Error('db down'); }) } as any;
    const svc = new QualityMetricsService(ds);
    const m = await svc.compute();
    expect(m.average_score).toBe(0);
    expect(m.profile_coverage).toBe(0);
  });
});
