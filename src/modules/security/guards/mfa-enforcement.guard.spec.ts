/**
 * Tests unitaires MfaEnforcementGuard (PHASE 5A).
 */
import { Test, TestingModule } from '@nestjs/testing';
import { ExecutionContext, HttpException } from '@nestjs/common';
import { MfaEnforcementGuard } from './mfa-enforcement.guard';
import { MfaService } from '../services/mfa.service';

function mockExecutionContext(user: any): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as any;
}

describe('MfaEnforcementGuard — PHASE 5A', () => {
  let guard: MfaEnforcementGuard;
  let mfaService: any;
  const originalBypass = process.env.MFA_BYPASS_SUPER_ADMIN;

  beforeEach(async () => {
    delete process.env.MFA_BYPASS_SUPER_ADMIN;
    mfaService = {
      isMfaEnabled: jest.fn(),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MfaEnforcementGuard,
        { provide: MfaService, useValue: mfaService },
      ],
    }).compile();
    guard = module.get<MfaEnforcementGuard>(MfaEnforcementGuard);
  });

  afterAll(() => {
    if (originalBypass !== undefined) process.env.MFA_BYPASS_SUPER_ADMIN = originalBypass;
  });

  describe('Pas d\'utilisateur attaché', () => {
    test('laisse passer (autre guard gérera)', async () => {
      const ctx = mockExecutionContext(undefined);
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });
  });

  describe('Rôles NON concernés par MFA (buyer/seller/supervisor)', () => {
    test.each(['buyer', 'seller', 'supervisor', 'guest', ''])(
      'role "%s" passe sans check MFA',
      async (role) => {
        const ctx = mockExecutionContext({ sub: 'user-1', role });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
        expect(mfaService.isMfaEnabled).not.toHaveBeenCalled();
      },
    );
  });

  describe('Rôles requérant MFA — MFA non activée → 428', () => {
    test.each(['bailiff', 'huissier', 'auctioneer', 'admin', 'super_admin', 'superadmin', 'administrator'])(
      'role "%s" sans MFA → HTTP 428 MFA_ENROLLMENT_REQUIRED',
      async (role) => {
        mfaService.isMfaEnabled.mockResolvedValueOnce(false);
        const ctx = mockExecutionContext({ sub: 'user-1', role });
        await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
        try {
          await guard.canActivate(ctx);
        } catch (err: any) {
          expect(err.getStatus()).toBe(428);
          expect(err.getResponse().error).toBe('MFA_ENROLLMENT_REQUIRED');
        }
      },
    );
  });

  describe('Rôles requérant MFA — MFA activée → passe', () => {
    test.each(['bailiff', 'admin', 'super_admin'])(
      'role "%s" avec MFA → autorisé',
      async (role) => {
        mfaService.isMfaEnabled.mockResolvedValue(true);
        const ctx = mockExecutionContext({ sub: 'user-1', role });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
      },
    );
  });

  describe('Bypass super_admin (env MFA_BYPASS_SUPER_ADMIN=true)', () => {
    test('super_admin sans MFA passe si MFA_BYPASS_SUPER_ADMIN=true', async () => {
      process.env.MFA_BYPASS_SUPER_ADMIN = 'true';
      const ctx = mockExecutionContext({ sub: 'sa-1', role: 'super_admin' });
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(mfaService.isMfaEnabled).not.toHaveBeenCalled();
      delete process.env.MFA_BYPASS_SUPER_ADMIN;
    });

    test('admin (non super_admin) sans MFA bloque MEME si bypass=true', async () => {
      process.env.MFA_BYPASS_SUPER_ADMIN = 'true';
      mfaService.isMfaEnabled.mockResolvedValueOnce(false);
      const ctx = mockExecutionContext({ sub: 'admin-1', role: 'admin' });
      await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
      delete process.env.MFA_BYPASS_SUPER_ADMIN;
    });
  });

  describe('Token sans sub/id → 401', () => {
    test('throw UNAUTHORIZED si pas d\'userId', async () => {
      const ctx = mockExecutionContext({ role: 'bailiff' }); // pas de sub/id
      await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
      try {
        await guard.canActivate(ctx);
      } catch (err: any) {
        expect(err.getStatus()).toBe(401);
        expect(err.getResponse().error).toBe('INVALID_TOKEN');
      }
    });
  });
});
