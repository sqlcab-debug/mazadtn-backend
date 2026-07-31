/**
 * SPRINT 4.5 — Test du correctif de faille MFA critique.
 * Un token mfa_pending ne doit JAMAIS authentifier une ressource protégée (Bearer).
 */
import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy.validate — rejet du partial token (mfa_pending)', () => {
  const strategy = new JwtStrategy();

  it('rejette un token mfa_pending=true', async () => {
    await expect(
      strategy.validate({ sub: 'u1', role: 'admin', mfa_pending: true }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepte un token normal (sans mfa_pending)', async () => {
    const payload = { sub: 'u1', role: 'admin', email: 'a@b.c' };
    await expect(strategy.validate(payload)).resolves.toEqual(payload);
  });

  it('accepte un token où mfa_pending est absent/false', async () => {
    await expect(
      strategy.validate({ sub: 'u2', role: 'buyer', mfa_pending: false }),
    ).resolves.toMatchObject({ sub: 'u2' });
  });
});
