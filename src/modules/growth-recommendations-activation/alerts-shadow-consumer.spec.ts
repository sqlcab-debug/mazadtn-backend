import { AlertsShadowConsumerService } from './alerts-shadow-consumer.service';

/** G1.3 — Smart Alerts consomme la reco en shadow (gate + décision). */
describe('G1.3 AlertsShadowConsumerService', () => {
  function make(flags: { enabled: boolean; activation: boolean; alerts: boolean }, recoItems: any[]) {
    const config = {
      isEnabled: jest.fn(async () => flags.enabled),
      isRecoActivationEnabled: jest.fn(async () => flags.activation),
      isRecoAlertsEnabled: jest.fn(async () => flags.alerts),
    } as any;
    const reco = { recommend: jest.fn(async () => ({ items: recoItems })) } as any;
    const exposure = { writeDecision: jest.fn(async () => undefined) } as any;
    return { svc: new AlertsShadowConsumerService(config, reco, exposure), reco, exposure };
  }
  const msg = { userId: 'U1', lotId: 'L1', saleId: 'S1', matchId: 'M1', priority: 'P0' } as any;

  it('gate OFF (activation) → skip, aucune reco, aucune décision', async () => {
    const { svc, reco, exposure } = make({ enabled: true, activation: false, alerts: true }, []);
    await svc.onAlertMatched(msg);
    expect(reco.recommend).not.toHaveBeenCalled();
    expect(exposure.writeDecision).not.toHaveBeenCalled();
    expect(svc.getStats().skipped).toBe(1);
  });

  it('ON + lot recommandé → décision alert_enriched avec rang/score', async () => {
    const { svc, exposure } = make({ enabled: true, activation: true, alerts: true },
      [{ lotId: 'X', score: 90, explanation: [] }, { lotId: 'L1', score: 77, explanation: [{ points: 30 }] }]);
    await svc.onAlertMatched(msg);
    expect(exposure.writeDecision).toHaveBeenCalledTimes(1);
    const arg = (exposure.writeDecision as jest.Mock).mock.calls[0][0];
    expect(arg.decision).toBe('alert_enriched');
    expect(arg.rank).toBe(2);
    expect(arg.score).toBe(77);
    expect(svc.getStats().enriched).toBe(1);
  });

  it('ON + lot NON recommandé → décision alert_not_recommended', async () => {
    const { svc, exposure } = make({ enabled: true, activation: true, alerts: true },
      [{ lotId: 'X', score: 90 }]);
    await svc.onAlertMatched(msg);
    const arg = (exposure.writeDecision as jest.Mock).mock.calls[0][0];
    expect(arg.decision).toBe('alert_not_recommended');
    expect(arg.rank).toBeNull();
    expect(svc.getStats().notRecommended).toBe(1);
  });

  it('ne modifie jamais l’alerte et ne lève jamais si la reco échoue', async () => {
    const { svc, reco } = make({ enabled: true, activation: true, alerts: true }, []);
    (reco.recommend as jest.Mock).mockRejectedValueOnce(new Error('boom'));
    await expect(svc.onAlertMatched(msg)).resolves.toBeUndefined();
    expect(svc.getStats().errors).toBe(1);
  });
});
