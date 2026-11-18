import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  extractSam,
  mapGroupsToRole,
  decideSsoSession,
  SsoAuthError,
  SsoConfig,
  SsoLookup,
} from './ad-sso.config';
import { AdSsoService } from './ad-sso.service';

const CFG: SsoConfig = {
  trustedSecret: 's3cr3t-proxy',
  jwtTtl: '15m',
  lookupBind: 'SQLFM\\svc_mazad_http',
  lookupPw: 'x',
  buyerGroup: 'MZ-DEV-01',
  adminGroup: '', // aucun admin par SSO sans approbation
};
const BASE = 'DC=SQLFM,DC=Prod';
const memberGroup = (cn: string) => `CN=${cn},CN=Users,${BASE}`;

const lookupMember = (over: Partial<SsoLookup> = {}): SsoLookup => ({
  enabled: true,
  memberOf: [memberGroup('MZ-DEV-01'), memberGroup('Domain Users')],
  objectGuid: '7ec35daa-4f1f-46a9-abe0-e7bc72082f7c',
  mail: 'dev-mazadtn@sqlfm.prod',
  upn: 'Dev-mazadtn@sqlfm.prod',
  firstName: 'Dev',
  lastName: 'Mazadtn',
  ...over,
});

describe('extractSam', () => {
  it('extrait le sam de user@REALM, DOMAIN\\user et bare', () => {
    expect(extractSam('Dev-mazadtn@SQLFM.PROD')).toBe('Dev-mazadtn');
    expect(extractSam('SQLFM\\Dev-mazadtn')).toBe('Dev-mazadtn');
    expect(extractSam('  Dev-mazadtn  ')).toBe('Dev-mazadtn');
  });
  it('rejette les principals vides/injection', () => {
    expect(extractSam('')).toBeNull();
    expect(extractSam('a b')).toBeNull();
    expect(extractSam('a(cn=*)')).toBeNull();
  });
});

describe('mapGroupsToRole', () => {
  it('MZ-DEV-01 → buyer (insensible à la casse)', () => {
    expect(mapGroupsToRole([memberGroup('mz-dev-01')], CFG)).toBe('buyer');
  });
  it('hors groupe → null', () => {
    expect(mapGroupsToRole([memberGroup('Autre')], CFG)).toBeNull();
    expect(mapGroupsToRole([], CFG)).toBeNull();
  });
  it('admin UNIQUEMENT si groupe admin configuré ET membre', () => {
    expect(mapGroupsToRole([memberGroup('MZ-DEV-ADMIN')], CFG)).toBeNull(); // adminGroup vide
    const withAdmin = { ...CFG, adminGroup: 'MZ-DEV-ADMIN' };
    expect(mapGroupsToRole([memberGroup('MZ-DEV-ADMIN')], withAdmin)).toBe('admin');
    expect(mapGroupsToRole([memberGroup('MZ-DEV-01')], withAdmin)).toBe('buyer');
  });
});

describe('decideSsoSession', () => {
  it('membre actif + bon secret → buyer', () => {
    expect(decideSsoSession('Dev-mazadtn@SQLFM.PROD', 's3cr3t-proxy', CFG, lookupMember()))
      .toEqual({ sam: 'Dev-mazadtn', role: 'buyer' });
  });
  it('secret absent/forgé → erreur proxy (accès direct / injection refusés)', () => {
    const expectProxy = (secret?: string) => {
      try { decideSsoSession('Dev-mazadtn', secret, CFG, lookupMember()); fail('devait lever'); }
      catch (e) { expect(e).toBeInstanceOf(SsoAuthError); expect((e as SsoAuthError).kind).toBe('proxy'); }
    };
    expectProxy(undefined);
    expectProxy('mauvais');
    expectProxy('');
  });
  it('compte désactivé → refus', () => {
    try { decideSsoSession('x', 's3cr3t-proxy', CFG, lookupMember({ enabled: false })); fail(); }
    catch (e) { expect((e as SsoAuthError).kind).toBe('disabled'); }
  });
  it('hors groupe autorisé → refus', () => {
    try { decideSsoSession('x', 's3cr3t-proxy', CFG, lookupMember({ memberOf: [memberGroup('Autre')] })); fail(); }
    catch (e) { expect((e as SsoAuthError).kind).toBe('nogroup'); }
  });
  it('compte introuvable → refus', () => {
    try { decideSsoSession('x', 's3cr3t-proxy', CFG, null); fail(); }
    catch (e) { expect((e as SsoAuthError).kind).toBe('notfound'); }
  });
  it('la décision ignore tout rôle applicatif stocké (rôle = mapping seul)', () => {
    // decide ne reçoit PAS le rôle stocké -> ne peut pas élever : toujours le rôle du groupe.
    expect(decideSsoSession('x', 's3cr3t-proxy', CFG, lookupMember()).role).toBe('buyer');
  });
});

describe('AdSsoService.login (dépendances mockées)', () => {
  const OLD = process.env;
  let signMock: jest.Mock;
  let svc: AdSsoService;

  beforeEach(() => {
    process.env = {
      ...OLD,
      AD_SSO_ENABLED: 'true',
      AD_SSO_TRUSTED_SECRET: 's3cr3t-proxy',
      AD_SSO_JWT_TTL: '15m',
      AD_DEV_LOOKUP_BIND: 'SQLFM\\svc_mazad_http',
      AD_DEV_LOOKUP_PW: 'x',
      AD_SSO_BUYER_GROUP: 'MZ-DEV-01',
      AD_SSO_ADMIN_GROUP: '',
    };
    signMock = jest.fn().mockResolvedValue('JWT.SIGNED');
    svc = new AdSsoService({} as any, { signAsync: signMock } as any);
  });
  afterEach(() => { process.env = OLD; jest.restoreAllMocks(); });

  it('compte DÉJÀ ADMIN en base → session BUYER (pas d\'élévation) + JWT 15m sans refresh', async () => {
    jest.spyOn<any, any>(svc as any, 'ldapLookupBySam').mockResolvedValue(lookupMember());
    // le compte lié est stocké en 'admin' → on ne doit PAS émettre une session admin
    jest.spyOn<any, any>(svc as any, 'linkOrCreateByGuid')
      .mockResolvedValue({ id: 'u-admin', email: 'dev-mazadtn@sqlfm.prod', role: 'admin' });

    const res = await svc.login('Dev-mazadtn@SQLFM.PROD', 's3cr3t-proxy');

    expect(signMock).toHaveBeenCalledTimes(1);
    const [payload, opts] = signMock.mock.calls[0];
    expect(payload.role).toBe('buyer');          // rôle = MAPPING, pas 'admin' stocké
    expect(payload.auth_source).toBe('ad_sso');
    expect(opts.expiresIn).toBe('15m');           // TTL réel 15 min
    expect(res.user.role).toBe('buyer');
    expect((res as any).refreshToken).toBeUndefined(); // aucun refresh token émis
    expect((res as any).refresh_token).toBeUndefined();
  });

  it('secret forgé / accès direct → 401, AUCUN accès LDAP', async () => {
    const ldapSpy = jest.spyOn<any, any>(svc as any, 'ldapLookupBySam');
    await expect(svc.login('admin@SQLFM.PROD', 'FORGE')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(ldapSpy).not.toHaveBeenCalled();        // refus AVANT tout accès AD
  });

  it('compte désactivé → 403', async () => {
    jest.spyOn<any, any>(svc as any, 'ldapLookupBySam').mockResolvedValue(lookupMember({ enabled: false }));
    jest.spyOn<any, any>(svc as any, 'linkOrCreateByGuid').mockResolvedValue({ id: 'u', email: 'e', role: 'buyer' });
    await expect(svc.login('x@SQLFM.PROD', 's3cr3t-proxy')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('hors groupe → 403', async () => {
    jest.spyOn<any, any>(svc as any, 'ldapLookupBySam')
      .mockResolvedValue(lookupMember({ memberOf: [memberGroup('Autre')] }));
    await expect(svc.login('x@SQLFM.PROD', 's3cr3t-proxy')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('le JWT RÉELLEMENT émis porte une expiration de 15 minutes (exp - iat = 900 s)', async () => {
    const jwt = new JwtService({ secret: 'test-secret' });
    const realSvc = new AdSsoService({} as any, jwt);
    jest.spyOn<any, any>(realSvc as any, 'ldapLookupBySam').mockResolvedValue(lookupMember());
    jest.spyOn<any, any>(realSvc as any, 'linkOrCreateByGuid')
      .mockResolvedValue({ id: 'u1', email: 'dev-mazadtn@sqlfm.prod', role: 'admin' });
    const res = await realSvc.login('Dev-mazadtn@SQLFM.PROD', 's3cr3t-proxy');
    const decoded: any = jwt.decode(res.token);
    expect(decoded.role).toBe('buyer');          // rôle = mapping (même compte admin en base)
    expect(decoded.auth_source).toBe('ad_sso');
    expect(decoded.exp - decoded.iat).toBe(900);  // 15 min exacts
  });
});
