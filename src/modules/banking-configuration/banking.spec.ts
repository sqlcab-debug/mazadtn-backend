import { BankingConfigurationService } from './banking-configuration.service';
import { BankingConfigService } from './banking-config.service';
import { maskIban, maskBic, sanitizeBankingLogPayload } from './banking-masking.util';
import { generateBankingReference, invalidReferenceVariables } from './banking-reference.generator';
import {
  bankingBlockHtml, winnerEmailPlainText, demoBankingEmailData,
  winnerEmailBilingualHtml, winnerEmailBilingualText, winnerEmailBilingualSubject,
} from './banking-email-payload.builder';

// ── Mocks repos in-memory ──
function makeSnapRepo() {
  const store = new Map<string, any>();
  let idc = 0;
  return {
    store,
    findOne: async ({ where }: any) => store.get(String(where.paymentId)) ?? null,
    create: (o: any) => ({ ...o }),
    save: async (o: any) => { const row = { id: o.id ?? 'snap-' + ++idc, createdAt: new Date(), ...o }; store.set(String(row.paymentId), row); return row; },
  } as any;
}
function makeConfigRepo(actives: any[]) {
  return { find: async () => actives, findOne: async () => null, create: (o: any) => o, save: async (o: any) => o } as any;
}
const noopRepo: any = { find: async () => [], findOne: async () => null, create: (o: any) => o, save: async (o: any) => o };
function makeOutboxRepo() {
  const store = new Map<string, any>();
  let idc = 0;
  const qb: any = {
    _vals: null,
    insert: () => qb, into: () => qb, values: (v: any) => { qb._vals = v; return qb; }, orIgnore: () => qb,
    execute: async () => {
      const key = `${qb._vals.paymentId}:${qb._vals.eventType}`;
      if (!store.has(key)) store.set(key, { id: 'ob-' + ++idc, ...qb._vals });
      return {};
    },
  };
  return {
    store,
    createQueryBuilder: () => qb,
    update: async (where: any, patch: any) => { for (const v of store.values()) if (v.id === where.id) Object.assign(v, patch); },
    findByIds: async (ids: string[]) => [...store.values()].filter((v) => ids.includes(v.id)),
    manager: { transaction: async (cb: any) => cb({ query: async () => [], getRepository: () => ({ findByIds: async () => [] }) }) },
  } as any;
}

function flags(center = true, email = false): BankingConfigService {
  const f = new BankingConfigService();
  jest.spyOn(f, 'isCenterEnabled').mockReturnValue(center);
  jest.spyOn(f, 'isWinnerEmailEnabled').mockReturnValue(email);
  return f;
}
function svc(configRepo: any, snapRepo: any, center = true, outboxRepo: any = makeOutboxRepo(), email = false) {
  return new BankingConfigurationService(configRepo, noopRepo, snapRepo, outboxRepo, flags(center, email));
}
const COMPLETE = {
  id: 'cfg-1', status: 'ACTIVE', isActive: true, version: 3,
  beneficiaryName: 'MAZADTN SARL', bankName: 'BIAT', bankBranch: 'Zarzis', iban: 'TN5904018104003691234567', bicSwift: 'BIATTNTT',
  bankAddress: 'Av. Mohamed V', countryCode: 'TN', currencyCode: 'TND',
  accountReferencePattern: 'MAZ-{Year}-{SaleNumber}-{LotNumber}', accountReferencePrefix: 'MAZ',
  accountingEmail: 'compta@mazadtn.com', accountingPhone: '+21675000000', paymentDeadlineHours: 360,
  paymentInstructions: 'Merci de régler par virement.', proofUploadInstructions: 'Déposez le reçu.',
  validFrom: null, validUntil: null,
};

describe('Banking — masquage', () => {
  it('MASK-01 IBAN masqué (4+4)', () => {
    expect(maskIban('TN5904018104003691234567')).toBe('TN59****************4567');
    expect(maskIban('TN59 0401 8104')).toBe(maskIban('TN590401 8104'.replace(/\s/g, '')));
    expect(maskIban(null)).toBe('');
  });
  it('MASK-02 BIC masqué (4)', () => {
    expect(maskBic('BIATTNTT')).toBe('BIAT****');
    expect(maskBic(null)).toBe('');
  });
  it('MASK-03 sanitizeBankingLogPayload masque iban/bic, garde le reste', () => {
    const out = sanitizeBankingLogPayload({ iban: 'TN5904018104003691234567', bicSwift: 'BIATTNTT', bankName: 'BIAT' });
    expect(out.iban).toContain('****'); expect(out.iban).not.toContain('0401810400369');
    expect(out.bicSwift).toBe('BIAT****'); expect(out.bankName).toBe('BIAT');
  });
});

describe('Banking — générateur de référence', () => {
  it('REF-01 déterministe + variables autorisées', () => {
    const r = generateBankingReference('MAZ-{Year}-{SaleNumber}-{LotNumber}', { year: 2026, saleNumber: 'S245', lotNumber: '3' });
    expect(r).toBe('MAZ-2026-S245-3');
    // même entrée → même sortie
    expect(generateBankingReference('MAZ-{Year}-{SaleNumber}-{LotNumber}', { year: 2026, saleNumber: 'S245', lotNumber: '3' })).toBe(r);
  });
  it('REF-02 variable interdite détectée', () => {
    expect(invalidReferenceVariables('MAZ-{Year}-{Email}')).toEqual(['Email']);
  });
  it('REF-03 pattern invalide → fallback sécurisé (pas de variable inconnue rendue)', () => {
    const r = generateBankingReference('X-{Email}', { year: 2026, saleNumber: 'S1', lotNumber: '2', paymentId: 'abcdef12' });
    expect(r).not.toContain('{'); expect(r).not.toContain('Email');
  });
  it('REF-04 caractères dangereux supprimés + pas d\'espace + longueur bornée', () => {
    const r = generateBankingReference('MAZ-{SaleNumber}', { saleNumber: 'A B/C#<script>' });
    expect(r).toMatch(/^[A-Z0-9-]+$/); expect(r.length).toBeLessThanOrEqual(35);
  });
  it('REF-05 fallback sans numéros → utilise hex payment (aucune donnée perso)', () => {
    const r = generateBankingReference(null, { year: 2026, paymentId: 'deadbeef-1111', winnerId: 'x', buyerId: 'y' });
    expect(r).toContain('2026'); expect(r).toMatch(/^[A-Z0-9-]+$/);
  });
});

describe('Banking — résolveur (fail-closed)', () => {
  it('RES-01 config active complète trouvée', async () => {
    const r = await svc(makeConfigRepo([COMPLETE]), makeSnapRepo()).resolveActive();
    expect(r.id).toBe('cfg-1');
  });
  it('RES-02 aucune config → MISSING', async () => {
    await expect(svc(makeConfigRepo([]), makeSnapRepo()).resolveActive())
      .rejects.toMatchObject({ response: { error: 'BANKING_CONFIGURATION_MISSING' } });
  });
  it('RES-03 config future ignorée → MISSING', async () => {
    const future = { ...COMPLETE, validFrom: new Date(Date.now() + 3600_000) };
    await expect(svc(makeConfigRepo([future]), makeSnapRepo()).resolveActive())
      .rejects.toMatchObject({ response: { error: 'BANKING_CONFIGURATION_MISSING' } });
  });
  it('RES-04 config expirée ignorée → MISSING', async () => {
    const past = { ...COMPLETE, validUntil: new Date(Date.now() - 3600_000) };
    await expect(svc(makeConfigRepo([past]), makeSnapRepo()).resolveActive())
      .rejects.toMatchObject({ response: { error: 'BANKING_CONFIGURATION_MISSING' } });
  });
  it('RES-05 plusieurs actives → CONFLICT', async () => {
    await expect(svc(makeConfigRepo([COMPLETE, { ...COMPLETE, id: 'cfg-2' }]), makeSnapRepo()).resolveActive())
      .rejects.toMatchObject({ response: { error: 'BANKING_CONFIGURATION_CONFLICT' } });
  });
  it('RES-06 config incomplète (IBAN manquant) → MISSING', async () => {
    await expect(svc(makeConfigRepo([{ ...COMPLETE, iban: null }]), makeSnapRepo()).resolveActive())
      .rejects.toMatchObject({ response: { error: 'BANKING_CONFIGURATION_MISSING' } });
  });
});

describe('Banking — snapshot (immuable, idempotent, best-effort)', () => {
  it('SNAP-01 crée un snapshot figé (référence générée, coordonnées copiées)', async () => {
    const snap = makeSnapRepo();
    const r = await svc(makeConfigRepo([COMPLETE]), snap).createSnapshotForPayment({
      paymentId: 'pay-1', lotId: 'lot-1', reference: { saleNumber: 'S245', lotNumber: '3', year: 2026 },
    });
    expect(r).toBeTruthy();
    expect(r!.iban).toBe(COMPLETE.iban);
    expect(r!.accountReference).toBe('MAZ-2026-S245-3');
    expect(r!.bankingConfigurationVersion).toBe(3);
    expect(Number(r!.paymentDeadlineHours)).toBe(360);
  });
  it('SNAP-02 idempotent : 2e appel renvoie le même snapshot', async () => {
    const snap = makeSnapRepo();
    const s = svc(makeConfigRepo([COMPLETE]), snap);
    const a = await s.createSnapshotForPayment({ paymentId: 'pay-2', reference: { saleNumber: 'S1', lotNumber: '1' } });
    const b = await s.createSnapshotForPayment({ paymentId: 'pay-2', reference: { saleNumber: 'S1', lotNumber: '1' } });
    expect(b!.id).toBe(a!.id);
    expect(snap.store.size).toBe(1);
  });
  it('SNAP-03 centre désactivé → null (aucun snapshot)', async () => {
    const r = await svc(makeConfigRepo([COMPLETE]), makeSnapRepo(), false)
      .createSnapshotForPayment({ paymentId: 'pay-3', reference: {} });
    expect(r).toBeNull();
  });
  it('SNAP-04 aucune config active → null (best-effort, ne bloque pas)', async () => {
    const r = await svc(makeConfigRepo([]), makeSnapRepo(), true)
      .createSnapshotForPayment({ paymentId: 'pay-4', reference: {} });
    expect(r).toBeNull();
  });
});

describe('Banking — outbox (fiabilité, idempotence, anti-rétroactif)', () => {
  it('OUTBOX-01 enqueue seulement si centre ET e-mail ON (Phase B)', async () => {
    // Phase A : centre ON, e-mail OFF → pas d'enqueue.
    const oA = makeOutboxRepo();
    await svc(makeConfigRepo([COMPLETE]), makeSnapRepo(), true, oA, false)
      .enqueueWinnerNotification({ paymentId: 'p1', lotId: 'l1' });
    expect(oA.store.size).toBe(0);
    // Phase B : centre ON, e-mail ON → enqueue.
    const oB = makeOutboxRepo();
    await svc(makeConfigRepo([COMPLETE]), makeSnapRepo(), true, oB, true)
      .enqueueWinnerNotification({ paymentId: 'p1', lotId: 'l1' });
    expect(oB.store.size).toBe(1);
  });
  it('OUTBOX-02 enqueue idempotent (unique payment+event) : 2e appel → 1 ligne', async () => {
    const o = makeOutboxRepo();
    const s = svc(makeConfigRepo([COMPLETE]), makeSnapRepo(), true, o, true);
    await s.enqueueWinnerNotification({ paymentId: 'p2', lotId: 'l2' });
    await s.enqueueWinnerNotification({ paymentId: 'p2', lotId: 'l2' });
    expect(o.store.size).toBe(1);
  });
  it('OUTBOX-03 markNotificationRetryOrFail : RETRY tant que < max, FAILED au max', async () => {
    const o = makeOutboxRepo();
    o.store.set('k', { id: 'ob-x', attemptCount: 1, maxAttempts: 8 });
    const s = svc(makeConfigRepo([]), makeSnapRepo(), true, o, true);
    await s.markNotificationRetryOrFail({ id: 'ob-x', attemptCount: 1, maxAttempts: 8 } as any, 'BANKING_SNAPSHOT_MISSING');
    expect([...o.store.values()][0].status).toBe('RETRY');
    await s.markNotificationRetryOrFail({ id: 'ob-x', attemptCount: 8, maxAttempts: 8 } as any, 'BANKING_SNAPSHOT_MISSING');
    expect([...o.store.values()][0].status).toBe('FAILED');
    expect([...o.store.values()][0].lastErrorCode).not.toMatch(/TN[0-9]/); // jamais d'IBAN dans le code d'erreur
  });
});

describe('Banking — payload e-mail', () => {
  const data = demoBankingEmailData({ iban: 'TN5904018104003691234567', bicSwift: 'BIATTNTT', accountReference: 'MAZ-2026-S245-3', bankName: 'BIAT', beneficiaryName: 'MAZADTN SARL', currency: 'TND' });
  it('MAIL-01 bloc HTML contient IBAN + référence + bénéficiaire', () => {
    const h = bankingBlockHtml(data);
    expect(h).toContain('TN5904018104003691234567');
    expect(h).toContain('MAZ-2026-S245-3');
    expect(h).toContain('MAZADTN SARL');
  });
  it('MAIL-02 texte brut complet : IBAN, référence, délai, aucun undefined/null', () => {
    const t = winnerEmailPlainText(data);
    expect(t).toContain('IBAN : TN5904018104003691234567');
    expect(t).toContain('RÉFÉRENCE OBLIGATOIRE DU VIREMENT : MAZ-2026-S245-3');
    expect(t).not.toMatch(/undefined|null/);
    expect(t).not.toContain('<'); // pas de HTML brut
  });
});

describe('Banking — template BILINGUE (arabe RTL puis français)', () => {
  const data = demoBankingEmailData({
    iban: 'TN5904018104003691234567', bicSwift: 'BIATTNTT', accountReference: 'MAZ-2026-S245-3',
    bankName: 'BIAT', beneficiaryName: 'MAZADTN SARL', currency: 'TND',
  });
  const html = winnerEmailBilingualHtml(data);
  it('BI-01 arabe AVANT français (ordre)', () => {
    expect(html.indexOf('lang="ar"')).toBeGreaterThan(-1);
    expect(html.indexOf('lang="fr"')).toBeGreaterThan(-1);
    expect(html.indexOf('lang="ar"')).toBeLessThan(html.indexOf('lang="fr"'));
  });
  it('BI-02 bloc arabe RTL (dir=rtl + text-align:right)', () => {
    expect(html).toMatch(/lang="ar"[^>]*dir="rtl"/);
    expect(html).toContain('text-align:right');
  });
  it('BI-03 bloc français LTR (dir=ltr)', () => {
    expect(html).toMatch(/lang="fr"[^>]*dir="ltr"/);
  });
  it('BI-04 IBAN / BIC / référence / montant isolés LTR (unicode-bidi:isolate)', () => {
    // Chaque valeur sensible dans le bloc arabe est enveloppée d'un span dir=ltr isolate.
    const arBlock = html.slice(html.indexOf('lang="ar"'), html.indexOf('lang="fr"'));
    for (const v of ['TN5904018104003691234567', 'BIATTNTT', 'MAZ-2026-S245-3']) {
      const i = arBlock.indexOf(v);
      expect(i).toBeGreaterThan(-1);
      const around = arBlock.slice(Math.max(0, i - 90), i);
      expect(around).toContain('unicode-bidi:isolate');
      expect(around).toContain('dir="ltr"');
    }
  });
  it('BI-05 sujet bilingue (arabe puis français)', () => {
    const s = winnerEmailBilingualSubject('L-3');
    expect(s.indexOf('مبروك')).toBeGreaterThan(-1);
    expect(s.indexOf('مبروك')).toBeLessThan(s.indexOf('Félicitations'));
  });
  it('BI-06 texte brut : arabe avant français, aucun HTML/undefined/null', () => {
    const t = winnerEmailBilingualText(data);
    expect(t.indexOf('العربية')).toBeLessThan(t.indexOf('FRANÇAIS'));
    expect(t).toContain('IBAN: TN5904018104003691234567');
    expect(t).not.toContain('<');
    expect(t).not.toMatch(/undefined|null/);
  });
});
