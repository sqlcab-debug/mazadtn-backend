import { TrafficSplitterService } from './traffic-splitter.service';

/** G1.4A — Traffic Splitter (déterminisme + stabilité). */
describe('G1.4A TrafficSplitterService', () => {
  const svc = new TrafficSplitterService();
  const variants = [{ key: 'control', weight: 50, is_control: true }, { key: 'treatment', weight: 50 }];

  it('bucket déterministe : même (exp,sujet) → même résultat', () => {
    const a = svc.inTraffic('exp1', 'user-42', 50);
    const b = svc.inTraffic('exp1', 'user-42', 50);
    expect(a.bucket).toBe(b.bucket);
    expect(a.in).toBe(b.in);
  });

  it('variante STABLE : un sujet garde toujours la même variante', () => {
    const v1 = svc.pickVariant('exp1', 'user-42', variants);
    const v2 = svc.pickVariant('exp1', 'user-42', variants);
    const v3 = svc.pickVariant('exp1', 'user-42', variants);
    expect(v1).toBe(v2);
    expect(v2).toBe(v3);
    expect(['control', 'treatment']).toContain(v1);
  });

  it('trafic 0 % → personne ; 100 % → tout le monde', () => {
    let inCount0 = 0, inCount100 = 0;
    for (let i = 0; i < 200; i++) {
      if (svc.inTraffic('e', `u${i}`, 0).in) inCount0++;
      if (svc.inTraffic('e', `u${i}`, 100).in) inCount100++;
    }
    expect(inCount0).toBe(0);
    expect(inCount100).toBe(200);
  });

  it('répartition ~proportionnelle au trafic (10 %)', () => {
    let inCount = 0;
    const N = 5000;
    for (let i = 0; i < N; i++) if (svc.inTraffic('exp-split', `subject-${i}`, 10).in) inCount++;
    const ratio = inCount / N;
    expect(ratio).toBeGreaterThan(0.07);
    expect(ratio).toBeLessThan(0.13);
  });

  it('répartition des variantes ~pondérée', () => {
    let control = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) if (svc.pickVariant('exp-v', `s-${i}`, variants) === 'control') control++;
    const ratio = control / N;
    expect(ratio).toBeGreaterThan(0.4);
    expect(ratio).toBeLessThan(0.6);
  });

  it('aucune variante pondérée → control', () => {
    expect(svc.pickVariant('e', 'u', [])).toBe('control');
    expect(svc.pickVariant('e', 'u', [{ key: 'x', weight: 0 }])).toBe('control');
  });
});
