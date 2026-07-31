import { FeedbackService } from './feedback.service';
import { BadRequestException } from '@nestjs/common';

/** G1.3 — Feedback skeleton (gated, sanitizé, no PII). */
describe('G1.3 FeedbackService', () => {
  function make(enabled: boolean) {
    const ds = { query: jest.fn(async () => []) } as any;
    const config = {
      isEnabled: jest.fn(async () => enabled),
      isRecoActivationEnabled: jest.fn(async () => enabled),
    } as any;
    return { svc: new FeedbackService(ds, config), ds };
  }

  it('gate OFF → non enregistré (aucune écriture)', async () => {
    const { svc, ds } = make(false);
    const r = await svc.record('U1', { feedbackType: 'clicked', lotId: '11111111-1111-1111-1111-111111111111' });
    expect(r.recorded).toBe(false);
    expect(ds.query).not.toHaveBeenCalled();
  });

  it('type invalide → 400', async () => {
    const { svc } = make(true);
    await expect(svc.record('U1', { feedbackType: 'hacked' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('type valide → enregistré, ids non-UUID ignorés (sanitisation)', async () => {
    const { svc, ds } = make(true);
    const r = await svc.record('U1', { feedbackType: 'bid_placed', lotId: 'not-a-uuid', context: 'homepage_user' });
    expect(r.recorded).toBe(true);
    const params = (ds.query as jest.Mock).mock.calls[0][1];
    // lot_id doit être null (non-UUID rejeté)
    expect(params[2]).toBeNull();
    expect(params[4]).toBe('bid_placed');
  });

  it('accepte tous les types du squelette', async () => {
    const { svc } = make(true);
    for (const t of ['viewed', 'clicked', 'ignored', 'saved', 'bid_started', 'bid_placed', 'converted']) {
      const r = await svc.record(null, { feedbackType: t });
      expect(r.recorded).toBe(true);
    }
  });
});
