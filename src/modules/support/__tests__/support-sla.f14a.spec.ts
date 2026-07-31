import { SupportSlaService } from '../support-sla.service';

/** F1.4a EVOL 4 — calcul SLA (fallback défauts si table indisponible) + détection de dépassement. */
describe('SupportSlaService (F1.4a)', () => {
  function svc(queryImpl?: any) {
    const ds: any = { query: queryImpl || jest.fn(async () => { throw new Error('no db'); }) };
    return new SupportSlaService(ds);
  }

  it('computeDueAt : critique = +24h (défaut)', async () => {
    const from = new Date('2026-06-14T10:00:00Z');
    const due = await svc().computeDueAt('urgent', from); // urgent → critical
    expect(due.getTime()).toBe(from.getTime() + 24 * 3600 * 1000);
  });

  it('computeDueAt : normale = +168h (7j)', async () => {
    const from = new Date('2026-06-14T10:00:00Z');
    const due = await svc().computeDueAt('normal', from);
    expect(due.getTime()).toBe(from.getTime() + 168 * 3600 * 1000);
  });

  it('computeDueAt : lit la table support_sla si dispo', async () => {
    const from = new Date('2026-06-14T10:00:00Z');
    const q = jest.fn(async () => [{ resolution_delay_hours: 5 }]);
    const due = await svc(q).computeDueAt('high', from);
    expect(due.getTime()).toBe(from.getTime() + 5 * 3600 * 1000);
  });

  it('isBreached : dépassé si due < now et non résolu', () => {
    const s = svc();
    const now = new Date('2026-06-14T12:00:00Z');
    expect(s.isBreached(new Date('2026-06-14T10:00:00Z'), null, now)).toBe(true);
    expect(s.isBreached(new Date('2026-06-14T14:00:00Z'), null, now)).toBe(false); // pas encore dû
    expect(s.isBreached(new Date('2026-06-14T10:00:00Z'), new Date('2026-06-14T11:00:00Z'), now)).toBe(false); // résolu
    expect(s.isBreached(null, null, now)).toBe(false);
  });
});
