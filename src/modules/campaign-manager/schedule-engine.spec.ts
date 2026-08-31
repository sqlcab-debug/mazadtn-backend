import { computeSchedule } from './schedule-engine';
const DAY = 86400000;
describe('schedule engine (événementiel, jamais dans le passé)', () => {
  it('vente dans 10 jours → J-7/J-3/J-1/H-3/H-0.5 planifiés', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const start = new Date(now + 10 * DAY).toISOString();
    const end = new Date(now + 11 * DAY).toISOString();
    const s = computeSchedule(start, end, now);
    const active = s.filter((x) => !x.skipped).map((x) => x.phase);
    expect(active).toEqual(expect.arrayContaining(['J-7', 'J-3', 'J-1', 'H-3', 'H-0.5', 'POST']));
    expect(s.every((x) => x.skipped || Date.parse(x.runAt!) >= now)).toBe(true);
  });
  it('vente dans 2 heures → J-7/J-3/J-1/H-3 skipped, H-0.5 planifié', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const start = new Date(now + 2 * 3600000).toISOString();
    const end = new Date(now + 3 * 3600000).toISOString();
    const s = computeSchedule(start, end, now);
    const skipped = s.filter((x) => x.skipped).map((x) => x.phase);
    expect(skipped).toEqual(expect.arrayContaining(['J-7', 'J-3', 'J-1']));
    const h05 = s.find((x) => x.phase === 'H-0.5');
    expect(h05?.skipped).toBe(false);
    expect(s.every((x) => x.skipped || Date.parse(x.runAt!) >= now)).toBe(true);
  });
  it('ancre absente → tout skipped', () => {
    expect(computeSchedule(null, null, Date.now()).every((x) => x.skipped)).toBe(true);
  });
});
