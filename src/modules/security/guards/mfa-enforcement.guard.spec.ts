/**
 * Tests unitaires MfaEnforcementGuard.
 * PHASE 5A + Politique MFA huissier configurable (MFA_ENFORCE_BAILIFFS, 2026-08-03).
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

describe('MfaEnforcementGuard', () => {
  let guard: MfaEnforcementGuard;
  let mfaService: any;
  const originalBypass = process.env.MFA_BYPASS_SUPER_ADMIN;
  const originalEnforceBailiffs = process.env.MFA_ENFORCE_BAILIFFS;

  beforeEach(async () => {
    delete process.env.MFA_BYPASS_SUPER_ADMIN;
    delete process.env.MFA_ENFORCE_BAILIFFS; // défaut = OFF (huissier non soumis)
    mfaService = { isMfaEnabled: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MfaEnforcementGuard,
        { provide: MfaService, useValue: mfaService },
      ],
    }).compile();
    guard = module.get<MfaEnforcementGuard>(MfaEnforcementGuard);
  });

  afterEach(() => {
    delete process.env.MFA_ENFORCE_BAILIFFS;
    delete process.env.MFA_BYPASS_SUPER_ADMIN;
  });

  afterAll(() => {
    if (originalBypass !== undefined) process.env.MFA_BYPASS_SUPER_ADMIN = originalBypass;
    if (originalEnforceBailiffs !== undefined) process.env.MFA_ENFORCE_BAILIFFS = originalEnforceBailiffs;
  });

  describe('Pas d\'utilisateur attaché', () => {
    test('laisse passer (autre guard gérera)', async () => {
      await expect(guard.canActivate(mockExecutionContext(undefined))).resolves.toBe(true);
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

  // --- ADMINISTRATEURS : MFA TOUJOURS obligatoire (flag huissier sans effet) ---
  describe('Admin/super_admin — MFA toujours obligatoire', () => {
    test.each(['admin', 'super_admin', 'superadmin', 'administrator'])(
      'role "%s" sans MFA → 428 (même flag huissier OFF)',
      async (role) => {
        mfaService.isMfaEnabled.mockResolvedValue(false);
        const ctx = mockExecutionContext({ sub: 'a-1', role });
        await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
        try { await guard.canActivate(ctx); } catch (err: any) {
          expect(err.getStatus()).toBe(428);
          expect(err.getResponse().error).toBe('MFA_ENROLLMENT_REQUIRED');
        }
      },
    );

    test('admin sans MFA → 428 même si MFA_ENFORCE_BAILIFFS=true', async () => {
      process.env.MFA_ENFORCE_BAILIFFS = 'true';
      mfaService.isMfaEnabled.mockResolvedValue(false);
      const ctx = mockExecutionContext({ sub: 'a-2', role: 'admin' });
      await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
    });

    test.each(['admin', 'super_admin'])(
      'role "%s" avec MFA → autorisé',
      async (role) => {
        mfaService.isMfaEnabled.mockResolvedValue(true);
        const ctx = mockExecutionContext({ sub: 'a-3', role });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
      },
    );
  });

  // --- HUISSIERS : soumis à MFA UNIQUEMENT si MFA_ENFORCE_BAILIFFS=true ---
  describe('Huissier (bailiff/auctioneer) — flag OFF (défaut) → NON soumis', () => {
    test.each(['bailiff', 'huissier', 'auctioneer'])(
      'role "%s" sans MFA + flag OFF → autorisé (aucun 428)',
      async (role) => {
        const ctx = mockExecutionContext({ sub: 'h-1', role });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
        expect(mfaService.isMfaEnabled).not.toHaveBeenCalled();
      },
    );
  });

  describe('Huissier — flag ON → soumis à MFA', () => {
    test.each(['bailiff', 'huissier', 'auctioneer'])(
      'role "%s" sans MFA + flag ON → 428',
      async (role) => {
        process.env.MFA_ENFORCE_BAILIFFS = 'true';
        mfaService.isMfaEnabled.mockResolvedValue(false);
        const ctx = mockExecutionContext({ sub: 'h-2', role });
        await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
        try { await guard.canActivate(ctx); } catch (err: any) {
          expect(err.getStatus()).toBe(428);
        }
      },
    );

    test('auctioneer avec MFA + flag ON → autorisé', async () => {
      process.env.MFA_ENFORCE_BAILIFFS = 'true';
      mfaService.isMfaEnabled.mockResolvedValue(true);
      const ctx = mockExecutionContext({ sub: 'h-3', role: 'auctioneer' });
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });
  });

  // --- Parsing strict du flag ---
  describe('MFA_ENFORCE_BAILIFFS — parsing strict', () => {
    test.each([
      ['true', true],
      ['TRUE', true],
      [' true ', true],
      ['false', false],
      ['1', false],
      ['yes', false],
      ['', false],
    ])('valeur "%s" → enforcement=%s', async (val, enforced) => {
      process.env.MFA_ENFORCE_BAILIFFS = val as string;
      mfaService.isMfaEnabled.mockResolvedValue(false);
      const ctx = mockExecutionContext({ sub: 'h-4', role: 'auctioneer' });
      if (enforced) {
        await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
      } else {
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
      }
    });

    test('undefined (non défini) → OFF → huissier autorisé', async () => {
      delete process.env.MFA_ENFORCE_BAILIFFS;
      const ctx = mockExecutionContext({ sub: 'h-5', role: 'bailiff' });
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });
  });

  describe('Bypass super_admin (env MFA_BYPASS_SUPER_ADMIN=true)', () => {
    test('super_admin sans MFA passe si MFA_BYPASS_SUPER_ADMIN=true', async () => {
      process.env.MFA_BYPASS_SUPER_ADMIN = 'true';
      const ctx = mockExecutionContext({ sub: 'sa-1', role: 'super_admin' });
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(mfaService.isMfaEnabled).not.toHaveBeenCalled();
    });

    test('admin (non super_admin) sans MFA bloque MEME si bypass=true', async () => {
      process.env.MFA_BYPASS_SUPER_ADMIN = 'true';
      mfaService.isMfaEnabled.mockResolvedValue(false);
      const ctx = mockExecutionContext({ sub: 'admin-1', role: 'admin' });
      await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
    });
  });

  describe('Token sans sub/id → 401 (rôle admin, soumis MFA)', () => {
    test('throw UNAUTHORIZED si pas d\'userId', async () => {
      const ctx = mockExecutionContext({ role: 'admin' }); // admin → dépasse le court-circuit huissier
      await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
      try { await guard.canActivate(ctx); } catch (err: any) {
        expect(err.getStatus()).toBe(401);
        expect(err.getResponse().error).toBe('INVALID_TOKEN');
      }
    });
  });
});
