import { isRelanceDue, isPaymentDefaulted, canAutoSuspendRole, daysBetween, RELANCE_OFFSETS_DAYS, PAYMENT_DEFAULT_GRACE_DAYS } from './dunning.util';

describe('dunning.util — isRelanceDue (cadence J0/J+2/J+4)', () => {
  const NOW = new Date('2026-07-27T10:00:00.000Z');
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
  const base = {
    status: 'pending',
    paymentDeadline: daysAgo(0), // échéance = aujourd'hui (J0)
    relanceCount: 0,
    lastRelanceAt: null as Date | null,
    now: NOW,
  };

  it('offsets par défaut = [0,2,4] (3 relances)', () => {
    expect(RELANCE_OFFSETS_DAYS).toEqual([0, 2, 4]);
  });

  it('J0, aucune relance → 1ère relance due', () => {
    expect(isRelanceDue(base)).toBe(true);
  });

  it('échéance dans le futur → pas de relance', () => {
    expect(isRelanceDue({ ...base, paymentDeadline: new Date(NOW.getTime() + 86_400_000) })).toBe(false);
  });

  it('statut paid → jamais de relance', () => {
    expect(isRelanceDue({ ...base, status: 'paid' })).toBe(false);
  });

  it('statut cancelled → jamais de relance', () => {
    expect(isRelanceDue({ ...base, status: 'cancelled' })).toBe(false);
  });

  it('statut overdue traité comme pending', () => {
    expect(isRelanceDue({ ...base, status: 'overdue' })).toBe(true);
  });

  it('relance déjà envoyée aujourd’hui → pas de 2e le même jour', () => {
    expect(isRelanceDue({ ...base, lastRelanceAt: new Date(NOW.getTime() - 3_600_000) })).toBe(false);
  });

  it('2e relance (offset 2) : due seulement à partir de J+2', () => {
    // relanceCount=1 → prochaine relance = offset[1]=2
    expect(isRelanceDue({ ...base, relanceCount: 1, paymentDeadline: daysAgo(1), lastRelanceAt: daysAgo(1) })).toBe(false);
    expect(isRelanceDue({ ...base, relanceCount: 1, paymentDeadline: daysAgo(2), lastRelanceAt: daysAgo(2) })).toBe(true);
  });

  it('3e relance (offset 4) : due à J+4', () => {
    expect(isRelanceDue({ ...base, relanceCount: 2, paymentDeadline: daysAgo(3), lastRelanceAt: daysAgo(1) })).toBe(false);
    expect(isRelanceDue({ ...base, relanceCount: 2, paymentDeadline: daysAgo(4), lastRelanceAt: daysAgo(2) })).toBe(true);
  });

  it('plafond atteint (relanceCount = 3) → plus de relance', () => {
    expect(isRelanceDue({ ...base, relanceCount: 3, paymentDeadline: daysAgo(10), lastRelanceAt: daysAgo(2) })).toBe(false);
  });

  it('rattrapage : cron a sauté des jours → relance en retard part quand même', () => {
    // 1ère relance jamais partie, on est déjà à J+5 → toujours due (offset 0)
    expect(isRelanceDue({ ...base, relanceCount: 0, paymentDeadline: daysAgo(5), lastRelanceAt: null })).toBe(true);
  });

  it('pas d’échéance → pas de relance', () => {
    expect(isRelanceDue({ ...base, paymentDeadline: null })).toBe(false);
  });

  it('daysBetween — plancher entier', () => {
    expect(daysBetween(NOW, daysAgo(2))).toBe(2);
    expect(daysBetween(NOW, new Date(NOW.getTime() - 86_400_000 - 3_600_000))).toBe(1);
  });
});

describe('dunning.util — isPaymentDefaulted (grâce J+5, strictement après J+4)', () => {
  const NOW = new Date('2026-07-27T10:00:00.000Z');
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
  const base = { status: 'overdue', paymentDeadline: daysAgo(5), now: NOW };

  it('grâce par défaut = 5 (strictement > dernière relance J+4)', () => {
    expect(PAYMENT_DEFAULT_GRACE_DAYS).toBe(5);
    expect(PAYMENT_DEFAULT_GRACE_DAYS).toBeGreaterThan(Math.max(...RELANCE_OFFSETS_DAYS));
  });

  it('J+5 échu non payé → défaut', () => {
    expect(isPaymentDefaulted(base)).toBe(true);
  });

  it('J+4 (dernière relance, pas encore la grâce) → PAS de défaut', () => {
    expect(isPaymentDefaulted({ ...base, paymentDeadline: daysAgo(4) })).toBe(false);
  });

  it('pending traité comme overdue', () => {
    expect(isPaymentDefaulted({ ...base, status: 'pending' })).toBe(true);
  });

  it('paid / cancelled → jamais de défaut', () => {
    expect(isPaymentDefaulted({ ...base, status: 'paid' })).toBe(false);
    expect(isPaymentDefaulted({ ...base, status: 'cancelled' })).toBe(false);
  });

  it('échéance future → pas de défaut', () => {
    expect(isPaymentDefaulted({ ...base, paymentDeadline: new Date(NOW.getTime() + 86_400_000) })).toBe(false);
  });

  it('graceDays configurable', () => {
    expect(isPaymentDefaulted({ ...base, paymentDeadline: daysAgo(3), graceDays: 3 })).toBe(true);
    expect(isPaymentDefaulted({ ...base, paymentDeadline: daysAgo(2), graceDays: 3 })).toBe(false);
  });

  it('pas d’échéance → pas de défaut', () => {
    expect(isPaymentDefaulted({ ...base, paymentDeadline: null })).toBe(false);
  });
});

describe('dunning.util — canAutoSuspendRole (Phase 3)', () => {
  it('acheteur → suspendable', () => {
    expect(canAutoSuspendRole('buyer')).toBe(true);
    expect(canAutoSuspendRole('BUYER')).toBe(true);
    expect(canAutoSuspendRole(null)).toBe(true); // rôle absent = acheteur par défaut
  });
  it('personnel + vendeur → JAMAIS suspendus auto', () => {
    for (const r of ['admin', 'super_admin', 'supervisor', 'bailiff', 'huissier', 'auctioneer', 'seller']) {
      expect(canAutoSuspendRole(r)).toBe(false);
    }
  });
});
