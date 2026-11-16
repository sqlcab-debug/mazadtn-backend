/**
 * FIX (2026-08-05) : un login sur un compte `pending_email` NE DOIT PLUS
 * régénérer ni renvoyer de code de validation (cause du DOUBLE e-mail :
 * inscription = 1 code, puis tentative de login = 2e code, l'ancien étant invalidé).
 */
jest.mock('bcrypt', () => ({
  compare: jest.fn().mockResolvedValue(true),
  hash: jest.fn().mockResolvedValue('hash'),
}));

import { AuthService } from './auth.service';

function makeService() {
  const pendingUser = {
    id: 'u1',
    email: 'buyer@example.com',
    status: 'pending_email',
    passwordHash: 'stored-hash',
    firstName: 'Ali',
    lastName: 'Ben',
  };
  const usersService: any = {
    findByEmail: jest.fn().mockResolvedValue(pendingUser),
    updateLastLogin: jest.fn(),
  };
  const emailService: any = {
    sendAccountValidationEmail: jest.fn().mockResolvedValue(undefined),
  };
  const usersRepository: any = { update: jest.fn(), findOne: jest.fn() };
  const svc = new AuthService(
    usersService,
    {} as any, // jwtService
    emailService,
    {} as any, // mfaService
    usersRepository,
    {} as any, // crm
    {} as any, // cgvService
  );
  return { svc, emailService, usersRepository };
}

describe('AuthService.login — pending_email n’envoie PAS de code (fix double e-mail)', () => {
  it('retourne pending_email SANS sendAccountValidationEmail ni régénération de token', async () => {
    const { svc, emailService, usersRepository } = makeService();
    const res: any = await svc.login({ email: 'buyer@example.com', password: 'pw' } as any);
    expect(res.pending_email).toBe(true);
    expect(res.email).toBe('buyer@example.com');
    expect(emailService.sendAccountValidationEmail).not.toHaveBeenCalled();
    expect(usersRepository.update).not.toHaveBeenCalled();
  });
});
