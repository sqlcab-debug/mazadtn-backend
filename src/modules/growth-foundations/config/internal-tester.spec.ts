import { GrowthConfigService } from './growth-config.service';

/** G3.0 — isInternalTester : ADMIN / SUPER_ADMIN / INTERNAL_TESTER + whitelist, rien d'autre. */
describe('G3.0 GrowthConfigService.isInternalTester', () => {
  function make(whitelistCsv?: string) {
    const config = { get: jest.fn(() => undefined) } as any;
    const settings = {
      get: jest.fn(async (key: string) =>
        key === 'growth.internalTesters' && whitelistCsv != null ? { value: whitelistCsv } : null),
    } as any;
    return new GrowthConfigService(config, settings);
  }

  it('rôle admin → interne', async () => {
    expect(await make().isInternalTester({ role: 'admin' })).toBe(true);
  });
  it('rôle super_admin → interne', async () => {
    expect(await make().isInternalTester({ role: 'super_admin' })).toBe(true);
  });
  it('rôle internal_tester → interne', async () => {
    expect(await make().isInternalTester({ role: 'internal_tester' })).toBe(true);
  });
  it('rôle buyer → NON interne (whitelist vide)', async () => {
    expect(await make().isInternalTester({ role: 'buyer', userId: 'u1', email: 'b@x.com' })).toBe(false);
  });
  it('rôle seller anonyme → NON interne', async () => {
    expect(await make().isInternalTester({ role: 'seller' })).toBe(false);
  });
  it('email présent dans la whitelist → interne (insensible à la casse)', async () => {
    const svc = make('Tester@Mazadtn.com , 11111111-1111-1111-1111-111111111111');
    expect(await svc.isInternalTester({ role: 'buyer', email: 'tester@mazadtn.com' })).toBe(true);
  });
  it('userId présent dans la whitelist → interne', async () => {
    const svc = make('11111111-1111-1111-1111-111111111111');
    expect(await svc.isInternalTester({ role: 'buyer', userId: '11111111-1111-1111-1111-111111111111' })).toBe(true);
  });
  it('email absent de la whitelist → NON interne', async () => {
    const svc = make('someone@else.com');
    expect(await svc.isInternalTester({ role: 'buyer', email: 'public@x.com' })).toBe(false);
  });
});
