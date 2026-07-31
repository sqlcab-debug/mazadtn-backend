import { InterestDecayService } from './interest-decay.service';

/** G1.2A — Décroissance temporelle (math pure, déterministe). */
describe('G1.2A InterestDecayService', () => {
  const d = new InterestDecayService();
  const DAY = 86_400_000;

  it('demi-vie : facteur = 0.5 à halfLife, 0.25 à 2×halfLife', () => {
    expect(d.decayFactor(180, 180)).toBeCloseTo(0.5, 5);
    expect(d.decayFactor(360, 180)).toBeCloseTo(0.25, 5);
    expect(d.decayFactor(0, 180)).toBe(1);
  });

  it('applyDecay : un score de 100 perd la moitié après une demi-vie', () => {
    const now = 1_000_000_000_000;
    const lastAt = now - 180 * DAY;
    expect(d.applyDecay(100, lastAt, now, 180)).toBeCloseTo(50, 4);
    expect(d.applyDecay(100, null, now, 180)).toBe(100); // pas d'ancrage → pas de décroissance
  });

  it('accumulate = décroissance(précédent) + poids·confiance', () => {
    const t0 = 1_000_000_000_000;
    const t1 = t0 + 180 * DAY;
    // score initial 10 à t0, nouvel événement poids 5 conf 1 à t1 (une demi-vie plus tard)
    const s = d.accumulate(10, t0, t1, 5, 1, 180);
    expect(s).toBeCloseTo(10 * 0.5 + 5, 4); // 10
  });

  it('normalize0100 : borné [0,100], monotone, 0 à score 0', () => {
    expect(d.normalize0100(0, 50)).toBe(0);
    const a = d.normalize0100(10, 50);
    const b = d.normalize0100(50, 50);
    const c = d.normalize0100(500, 50);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
    expect(c).toBeLessThanOrEqual(100);
    expect(a).toBeGreaterThanOrEqual(0);
  });

  it('reproductible : même flux → même score (repli déterministe)', () => {
    const fold = () => {
      const t0 = 1_700_000_000_000;
      let score = 0;
      let at: number | null = null;
      for (let i = 0; i < 5; i++) {
        const evAt = t0 + i * 10 * DAY;
        score = d.accumulate(score, at, evAt, 5, 1, 180);
        at = evAt;
      }
      return score;
    };
    expect(fold()).toBe(fold());
  });
});
