/**
 * SPRINT 4 — Tests Turnstile (soft mode). Logique pure + comportement du service
 * (sans réseau ni DB réelle ; verifyRemote stubbé, DataSource factice).
 */
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import {
  TurnstileService,
  VerifyResult,
  evaluateTurnstileOutcome,
} from './turnstile.service';

describe('evaluateTurnstileOutcome (pur)', () => {
  it('route désactivée → SKIPPED_DISABLED / allow', () => {
    expect(evaluateTurnstileOutcome({ routeEnabled: false, hasSecret: false, hasToken: false, verify: 'not_called', failOpen: false }))
      .toEqual({ status: 'SKIPPED_DISABLED', action: 'allow' });
  });
  it('activée sans secret → CONFIG_ERROR / throw_config', () => {
    expect(evaluateTurnstileOutcome({ routeEnabled: true, hasSecret: false, hasToken: true, verify: 'not_called', failOpen: false }))
      .toEqual({ status: 'CONFIG_ERROR', action: 'throw_config' });
  });
  it('activée, token absent → REQUIRED / throw_required', () => {
    expect(evaluateTurnstileOutcome({ routeEnabled: true, hasSecret: true, hasToken: false, verify: 'not_called', failOpen: false }))
      .toEqual({ status: 'REQUIRED', action: 'throw_required' });
  });
  it('token valide → SUCCESS / allow', () => {
    expect(evaluateTurnstileOutcome({ routeEnabled: true, hasSecret: true, hasToken: true, verify: 'success', failOpen: false }))
      .toEqual({ status: 'SUCCESS', action: 'allow' });
  });
  it('token invalide → FAILED / throw_failed', () => {
    expect(evaluateTurnstileOutcome({ routeEnabled: true, hasSecret: true, hasToken: true, verify: 'failed', failOpen: false }))
      .toEqual({ status: 'FAILED', action: 'throw_failed' });
  });
  it('token périmé/réutilisé + fail_open=true → STALE_ALLOWED / allow', () => {
    expect(evaluateTurnstileOutcome({ routeEnabled: true, hasSecret: true, hasToken: true, verify: 'stale', failOpen: true }))
      .toEqual({ status: 'STALE_ALLOWED', action: 'allow' });
  });
  it('token périmé/réutilisé + fail_open=false → FAILED / throw_failed (strict inchangé)', () => {
    expect(evaluateTurnstileOutcome({ routeEnabled: true, hasSecret: true, hasToken: true, verify: 'stale', failOpen: false }))
      .toEqual({ status: 'FAILED', action: 'throw_failed' });
  });
  it('API error + fail_open=true → FAIL_OPEN_ALLOWED / allow', () => {
    expect(evaluateTurnstileOutcome({ routeEnabled: true, hasSecret: true, hasToken: true, verify: 'api_error', failOpen: true }))
      .toEqual({ status: 'FAIL_OPEN_ALLOWED', action: 'allow' });
  });
  it('API error + fail_open=false → API_ERROR / throw_api', () => {
    expect(evaluateTurnstileOutcome({ routeEnabled: true, hasSecret: true, hasToken: true, verify: 'api_error', failOpen: false }))
      .toEqual({ status: 'API_ERROR', action: 'throw_api' });
  });
});

// ── Service : DataSource factice qui ÉCHOUE (prouve logging non bloquant) ──
const failingDataSource: any = {
  query: async () => {
    throw new Error('DB down');
  },
};

class TestTurnstile extends TurnstileService {
  public stub: VerifyResult = 'success';
  public stubCodes: string[] = [];
  protected async verifyRemote(): Promise<{ result: VerifyResult; codes: string[] }> {
    return { result: this.stub, codes: this.stubCodes };
  }
}

const reqOf = () => ({ ip: '1.2.3.4', headers: { 'user-agent': 'jest' }, method: 'POST', url: '/auth/login' });

const ENV = process.env;
function setEnv(over: Record<string, string | undefined>) {
  process.env = { ...ENV, ...over };
}

describe('TurnstileService.ensure', () => {
  afterEach(() => {
    process.env = ENV;
  });

  it('global disabled → flux inchangé (SKIPPED), aucune exception', async () => {
    setEnv({ TURNSTILE_ENABLED: 'false' });
    const svc = new TestTurnstile(failingDataSource);
    await expect(svc.ensure('login', undefined, reqOf())).resolves.toEqual({ status: 'SKIPPED_DISABLED' });
  });

  it('login disabled (global on, route off) → SKIPPED', async () => {
    setEnv({ TURNSTILE_ENABLED: 'true', TURNSTILE_LOGIN_ENABLED: 'false' });
    const svc = new TestTurnstile(failingDataSource);
    await expect(svc.ensure('login', 'tok', reqOf())).resolves.toEqual({ status: 'SKIPPED_DISABLED' });
  });

  it('enabled + secret absent → ServiceUnavailable (config)', async () => {
    setEnv({ TURNSTILE_ENABLED: 'true', TURNSTILE_LOGIN_ENABLED: 'true', TURNSTILE_SECRET_KEY: '' });
    const svc = new TestTurnstile(failingDataSource);
    await expect(svc.ensure('login', 'tok', reqOf())).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('enabled + token absent → BadRequest (required)', async () => {
    setEnv({ TURNSTILE_ENABLED: 'true', TURNSTILE_LOGIN_ENABLED: 'true', TURNSTILE_SECRET_KEY: 's' });
    const svc = new TestTurnstile(failingDataSource);
    await expect(svc.ensure('login', '', reqOf())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('enabled + token valide → SUCCESS (logging échoue mais ne casse pas le flux)', async () => {
    setEnv({ TURNSTILE_ENABLED: 'true', TURNSTILE_LOGIN_ENABLED: 'true', TURNSTILE_SECRET_KEY: 's' });
    const svc = new TestTurnstile(failingDataSource);
    svc.stub = 'success';
    await expect(svc.ensure('login', 'tok', reqOf())).resolves.toEqual({ status: 'SUCCESS' });
  });

  it('enabled + token invalide → BadRequest (failed)', async () => {
    setEnv({ TURNSTILE_ENABLED: 'true', TURNSTILE_LOGIN_ENABLED: 'true', TURNSTILE_SECRET_KEY: 's' });
    const svc = new TestTurnstile(failingDataSource);
    svc.stub = 'failed';
    await expect(svc.ensure('login', 'tok', reqOf())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('token périmé/réutilisé + fail_open=true → STALE_ALLOWED (retry humain non bloqué)', async () => {
    setEnv({ TURNSTILE_ENABLED: 'true', TURNSTILE_LOGIN_ENABLED: 'true', TURNSTILE_SECRET_KEY: 's', TURNSTILE_FAIL_OPEN: 'true' });
    const svc = new TestTurnstile(failingDataSource);
    svc.stub = 'stale';
    await expect(svc.ensure('login', 'tok', reqOf())).resolves.toEqual({ status: 'STALE_ALLOWED' });
  });

  it('token périmé/réutilisé + fail_open=false → BadRequest (strict)', async () => {
    setEnv({ TURNSTILE_ENABLED: 'true', TURNSTILE_LOGIN_ENABLED: 'true', TURNSTILE_SECRET_KEY: 's', TURNSTILE_FAIL_OPEN: 'false' });
    const svc = new TestTurnstile(failingDataSource);
    svc.stub = 'stale';
    await expect(svc.ensure('login', 'tok', reqOf())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('API error + fail_open=true → FAIL_OPEN_ALLOWED', async () => {
    setEnv({ TURNSTILE_ENABLED: 'true', TURNSTILE_LOGIN_ENABLED: 'true', TURNSTILE_SECRET_KEY: 's', TURNSTILE_FAIL_OPEN: 'true' });
    const svc = new TestTurnstile(failingDataSource);
    svc.stub = 'api_error';
    await expect(svc.ensure('login', 'tok', reqOf())).resolves.toEqual({ status: 'FAIL_OPEN_ALLOWED' });
  });

  it('API error + fail_open=false → ServiceUnavailable', async () => {
    setEnv({ TURNSTILE_ENABLED: 'true', TURNSTILE_LOGIN_ENABLED: 'true', TURNSTILE_SECRET_KEY: 's', TURNSTILE_FAIL_OPEN: 'false' });
    const svc = new TestTurnstile(failingDataSource);
    svc.stub = 'api_error';
    await expect(svc.ensure('login', 'tok', reqOf())).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
