import { InterestsShadowListener } from './interests-shadow.listener';

/** G1.2A — Listener shadow : double gate growth.enabled + growth.interests.enabled. */
describe('G1.2A InterestsShadowListener (gate)', () => {
  function make(enabled: boolean, interests: boolean) {
    const config = {
      isEnabled: jest.fn(async () => enabled),
      isInterestsEnabled: jest.fn(async () => interests),
    } as any;
    const signals = { extract: jest.fn(async () => ({ userId: 'U1', occurredAt: new Date(), signals: [] })) } as any;
    const scores = { ingest: jest.fn(async () => undefined) } as any;
    return { listener: new InterestsShadowListener(config, signals, scores), signals, scores };
  }
  const msg = { type: 'bid.placed', payload: { lotId: 'L1', bidderUserId: 'U1' }, userId: 'U1' } as any;

  it('growth OFF → aucun calcul', async () => {
    const { listener, signals, scores } = make(false, true);
    await listener.onDomainEvent(msg);
    expect(signals.extract).not.toHaveBeenCalled();
    expect(scores.ingest).not.toHaveBeenCalled();
  });

  it('interests OFF → aucun calcul', async () => {
    const { listener, signals } = make(true, false);
    await listener.onDomainEvent(msg);
    expect(signals.extract).not.toHaveBeenCalled();
  });

  it('growth ON + interests ON → extrait + ingère', async () => {
    const { listener, signals, scores } = make(true, true);
    await listener.onDomainEvent(msg);
    expect(signals.extract).toHaveBeenCalledWith(msg);
    expect(scores.ingest).toHaveBeenCalled();
  });

  it('ne lève jamais si le moteur échoue', async () => {
    const { listener, signals } = make(true, true);
    (signals.extract as jest.Mock).mockRejectedValueOnce(new Error('boom'));
    await expect(listener.onDomainEvent(msg)).resolves.toBeUndefined();
  });
});
