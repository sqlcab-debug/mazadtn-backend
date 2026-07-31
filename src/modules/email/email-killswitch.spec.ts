import { EmailService } from './email.service';

/** PALIER 2.8 — kill-switch email fail-closed. Aucune DB, aucun secret. */
function makeService(findImpl = jest.fn().mockResolvedValue([])) {
  const settingsRepo: any = { find: findImpl };
  return { svc: new EmailService(settingsRepo), settingsRepo };
}

const OPTS = { to: 'x@mazadtn.invalid', subject: 'test', html: '<p>x</p>' };

describe('EmailService — kill-switch EMAIL_SEND_ENABLED (fail-closed)', () => {
  const OLD = { ...process.env };
  afterEach(() => { process.env = { ...OLD }; });

  it('=false → SKIPPED, aucune lecture de config (aucun secret lu)', async () => {
    process.env.EMAIL_SEND_ENABLED = 'false';
    const { svc, settingsRepo } = makeService();
    const r = await svc.send(OPTS as any);
    expect(r).toEqual({ success: false, error: 'EMAIL_SEND_DISABLED' });
    expect(settingsRepo.find).not.toHaveBeenCalled();
  });

  it('valeur invalide → fail-closed (SKIPPED)', async () => {
    process.env.EMAIL_SEND_ENABLED = 'yes';
    const { svc } = makeService();
    expect((await svc.send(OPTS as any)).error).toBe('EMAIL_SEND_DISABLED');
  });

  it('absent + NODE_ENV=test → SKIPPED (fail-closed hors prod)', async () => {
    delete process.env.EMAIL_SEND_ENABLED;
    process.env.NODE_ENV = 'test';
    const { svc } = makeService();
    expect((await svc.send(OPTS as any)).error).toBe('EMAIL_SEND_DISABLED');
  });

  it('absent + NODE_ENV=production → passe le gate (comportement inchangé)', async () => {
    delete process.env.EMAIL_SEND_ENABLED;
    process.env.NODE_ENV = 'production';
    const { svc, settingsRepo } = makeService();
    const r = await svc.send(OPTS as any);
    // dépasse le kill-switch → tente la config (SMTP absent) → PAS EMAIL_SEND_DISABLED
    expect(r.error).not.toBe('EMAIL_SEND_DISABLED');
    expect(settingsRepo.find).toHaveBeenCalled();
  });

  it('absent + NODE_ENV=prod (valeur RÉELLE prod MazadTN) → passe le gate (emails NON coupés)', async () => {
    delete process.env.EMAIL_SEND_ENABLED;
    process.env.NODE_ENV = 'prod';
    const { svc, settingsRepo } = makeService();
    const r = await svc.send(OPTS as any);
    expect(r.error).not.toBe('EMAIL_SEND_DISABLED');
    expect(settingsRepo.find).toHaveBeenCalled();
  });

  it('=true → passe le gate', async () => {
    process.env.EMAIL_SEND_ENABLED = 'true';
    process.env.NODE_ENV = 'test';
    const { svc, settingsRepo } = makeService();
    const r = await svc.send(OPTS as any);
    expect(r.error).not.toBe('EMAIL_SEND_DISABLED');
    expect(settingsRepo.find).toHaveBeenCalled();
  });

  it('multi-destinataires : SKIPPED sans envoi', async () => {
    process.env.EMAIL_SEND_ENABLED = 'false';
    const { svc } = makeService();
    const r = await svc.send({ to: ['a@mazadtn.invalid', 'b@mazadtn.invalid'], subject: 's', html: 'x' } as any);
    expect(r.error).toBe('EMAIL_SEND_DISABLED');
  });
});
