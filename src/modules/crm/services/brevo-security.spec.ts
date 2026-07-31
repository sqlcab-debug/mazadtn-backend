import { CrmBrevoService } from './crm-brevo.service';

/**
 * PALIER 2.8 — sécurité intégration Brevo : kill-switch BREVO_SYNC_ENABLED (fail-closed)
 * + clé lue en priorité depuis l'environnement (Secrets Manager), sans appel API ni fuite.
 */
function build(settingsGet = jest.fn().mockResolvedValue(null)) {
  const ds: any = { query: jest.fn().mockResolvedValue([{ c: 0 }]) };
  const settings: any = { get: settingsGet, set: jest.fn() };
  const crm: any = { syncAll: jest.fn().mockResolvedValue({ processed: 0, total: 0 }) };
  const svc = new CrmBrevoService(ds, settings, crm);
  return { svc, ds, settings, crm };
}
const actor: any = { id: 'admin' };

describe('CrmBrevoService — sécurité (Palier 2.8)', () => {
  const OLD = { ...process.env };
  afterEach(() => { process.env = { ...OLD }; });

  it('BREVO-01 — SYNC=false → SKIPPED, aucun appel API/CRM', async () => {
    process.env.BREVO_SYNC_ENABLED = 'false';
    const { svc, crm, ds } = build();
    const r = await svc.syncCrm(actor);
    expect(r.sample).toContain('SKIPPED — BREVO_SYNC_DISABLED');
    expect(r.synced).toBe(0);
    expect(crm.syncAll).not.toHaveBeenCalled();
    expect(ds.query).not.toHaveBeenCalled();
  });

  it('BREVO-02 — SYNC invalide → fail-closed (SKIPPED)', async () => {
    process.env.BREVO_SYNC_ENABLED = 'oui';
    const { svc } = build();
    expect((await svc.syncCrm(actor)).sample).toContain('SKIPPED — BREVO_SYNC_DISABLED');
  });

  it('BREVO-03 — SYNC absent + NODE_ENV=test → désactivé (SKIPPED)', async () => {
    delete process.env.BREVO_SYNC_ENABLED;
    process.env.NODE_ENV = 'test';
    const { svc, crm } = build();
    expect((await svc.syncCrm(actor)).sample).toContain('SKIPPED — BREVO_SYNC_DISABLED');
    expect(crm.syncAll).not.toHaveBeenCalled();
  });

  it('BREVO-04 — clé lue en PRIORITÉ depuis env (settings brevo_api_key non lu)', async () => {
    process.env.BREVO_API_KEY = 'xkeysib-envsecret';
    const settingsGet = jest.fn().mockResolvedValue(null);
    const { svc, settings } = build(settingsGet);
    const s = await svc.status();
    expect(s.configured).toBe(true); // clé trouvée via env
    // la clé n'a PAS été lue depuis la DB (env prioritaire)
    expect(settings.get).not.toHaveBeenCalledWith('brevo_api_key');
  });

  it('BREVO-05 — repli DB si pas d\'env (clé lue depuis app_settings)', async () => {
    delete process.env.BREVO_API_KEY;
    const settingsGet = jest.fn().mockImplementation((k: string) =>
      Promise.resolve(k === 'brevo_api_key' ? { value: 'xkeysib-dbkey' } : null),
    );
    const { svc, settings } = build(settingsGet);
    const s = await svc.status();
    expect(s.configured).toBe(true);
    expect(settings.get).toHaveBeenCalledWith('brevo_api_key'); // repli DB utilisé
  });

  it('BREVO-06 — aucune clé (ni env ni DB) → intégration non configurée, aucune fuite', async () => {
    delete process.env.BREVO_API_KEY;
    const { svc } = build(jest.fn().mockResolvedValue(null));
    const s = await svc.status();
    expect(s.configured).toBe(false);
    expect(s.account).toBeNull();
  });
});
