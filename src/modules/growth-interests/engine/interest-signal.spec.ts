import { InterestSignalService } from './interest-signal.service';
import { InterestDimension } from '../growth-interests.constants';

/** G1.2A — Extraction des signaux depuis les événements G1.0. */
describe('G1.2A InterestSignalService', () => {
  function make(lotCtx: any | null) {
    const ds = {
      query: jest.fn(async () => (lotCtx ? [lotCtx] : [])),
    } as any;
    const weights = { signalWeight: jest.fn(async () => 5) } as any;
    return new InterestSignalService(ds, weights);
  }

  const lotCtx = {
    category_id: 'cat-1', seller_id: 'sel-1', location_city: 'Tunis',
    location_governorate: 'Tunis', current_price: 15000, starting_price: 10000, sale_type: 'standard',
  };

  it('bid.placed avec lot → utilisateur + signaux catalogue + comportement', async () => {
    const svc = make(lotCtx);
    const ex = await svc.extract({ type: 'bid.placed', payload: { lotId: 'L1', bidderUserId: 'U1' }, userId: 'U1' } as any);
    expect(ex.userId).toBe('U1');
    const dims = ex.signals.map((s) => s.dimension);
    expect(dims).toContain(InterestDimension.BEHAVIOR);
    expect(dims).toContain(InterestDimension.CATEGORY);
    expect(dims).toContain(InterestDimension.SELLER);
    expect(dims).toContain(InterestDimension.REGION);
    expect(dims).toContain(InterestDimension.CITY);
    expect(dims).toContain(InterestDimension.SALE_TYPE);
    expect(dims).toContain(InterestDimension.PRICE_BAND);
    // price 15000 → bande 5k-20k
    expect(ex.signals.find((s) => s.dimension === InterestDimension.PRICE_BAND)?.key).toBe('5k-20k');
  });

  it('événement catalogue sans utilisateur (sale.published) → aucun signal', async () => {
    const svc = make(lotCtx);
    const ex = await svc.extract({ type: 'sale.published', payload: { saleId: 'S1' }, userId: null } as any);
    expect(ex.userId).toBeNull();
    expect(ex.signals).toHaveLength(0);
  });

  it('user.registered → signal comportemental de récence, sans lot', async () => {
    const svc = make(null);
    const ex = await svc.extract({ type: 'user.registered', payload: { userId: 'U9' }, userId: 'U9' } as any);
    expect(ex.userId).toBe('U9');
    expect(ex.signals).toHaveLength(1);
    expect(ex.signals[0].dimension).toBe(InterestDimension.BEHAVIOR);
    expect(ex.signals[0].key).toBe('recency');
  });

  it('payment.completed → cible winnerUserId', async () => {
    const svc = make(lotCtx);
    const ex = await svc.extract({ type: 'payment.completed', payload: { lotId: 'L1', winnerUserId: 'U7' }, userId: null } as any);
    expect(ex.userId).toBe('U7');
    expect(ex.signals.find((s) => s.dimension === InterestDimension.BEHAVIOR)?.key).toBe('payments');
  });
});
