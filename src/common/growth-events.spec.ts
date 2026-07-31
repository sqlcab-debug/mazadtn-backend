import { EventEmitter2 } from '@nestjs/event-emitter';
import { GROWTH_EVENT_CHANNEL, emitGrowth, GrowthDomainMessage } from './growth-events';

/**
 * G1.0 — `emitGrowth()` : pont neutre métier → Growth.
 * Doit être fire-and-forget, ne JAMAIS lever, et poser un message normalisé.
 */
describe('G1.0 emitGrowth (bridge neutre)', () => {
  it('émet un GrowthDomainMessage normalisé sur le canal dédié', () => {
    const emitter = new EventEmitter2();
    const received: GrowthDomainMessage[] = [];
    emitter.on(GROWTH_EVENT_CHANNEL, (m: GrowthDomainMessage) => received.push(m));

    emitGrowth(emitter, 'bid.placed', { lotId: 'L1', amount: 100 }, 'U1');

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({
      type: 'bid.placed',
      payload: { lotId: 'L1', amount: 100 },
      userId: 'U1',
    });
  });

  it('normalise userId absent en null', () => {
    const emitter = new EventEmitter2();
    let msg: GrowthDomainMessage | null = null;
    emitter.on(GROWTH_EVENT_CHANNEL, (m: GrowthDomainMessage) => (msg = m));

    emitGrowth(emitter, 'sale.published', { saleId: 'S1' });

    expect(msg).not.toBeNull();
    expect(msg!.userId).toBeNull();
  });

  it('ne lève JAMAIS même si l’emitter est null/undefined (fire-and-forget)', () => {
    expect(() => emitGrowth(null, 'x', {})).not.toThrow();
    expect(() => emitGrowth(undefined, 'x', {})).not.toThrow();
  });

  it('ne lève JAMAIS même si emit() jette (métier jamais bloqué)', () => {
    const broken = {
      emit: () => {
        throw new Error('bus down');
      },
    } as unknown as EventEmitter2;
    expect(() => emitGrowth(broken, 'x', {})).not.toThrow();
  });
});
