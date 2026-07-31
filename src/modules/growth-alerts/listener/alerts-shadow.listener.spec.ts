import { AlertsShadowListener } from './alerts-shadow.listener';

/** G1.1 — Listener shadow : double gate growth.enabled + growth.alerts.enabled. */
describe('G1.1 AlertsShadowListener (gate)', () => {
  function make(enabled: boolean, alerts: boolean) {
    const config = {
      isEnabled: jest.fn(async () => enabled),
      isAlertsEnabled: jest.fn(async () => alerts),
    } as any;
    const match = { processEvent: jest.fn(async () => undefined) } as any;
    return { listener: new AlertsShadowListener(config, match), match };
  }
  const msg = { type: 'lot.activated', payload: { lotId: 'L1' }, userId: null } as any;

  it('growth OFF → aucun calcul', async () => {
    const { listener, match } = make(false, true);
    await listener.onDomainEvent(msg);
    expect(match.processEvent).not.toHaveBeenCalled();
  });

  it('alerts OFF → aucun calcul', async () => {
    const { listener, match } = make(true, false);
    await listener.onDomainEvent(msg);
    expect(match.processEvent).not.toHaveBeenCalled();
  });

  it('growth ON + alerts ON → délègue au match engine', async () => {
    const { listener, match } = make(true, true);
    await listener.onDomainEvent(msg);
    expect(match.processEvent).toHaveBeenCalledWith(msg);
  });

  it('ne lève jamais si le match engine échoue', async () => {
    const { listener, match } = make(true, true);
    (match.processEvent as jest.Mock).mockRejectedValueOnce(new Error('boom'));
    await expect(listener.onDomainEvent(msg)).resolves.toBeUndefined();
  });
});
