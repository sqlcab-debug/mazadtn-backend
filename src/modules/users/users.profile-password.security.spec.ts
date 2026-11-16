import { BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { UsersService } from './users.service';

/** Instancie le service avec un repo mocké (updateProfile n'utilise que usersRepository). */
function build(user: any) {
  const save = jest.fn(async (u: any) => u);
  const repo = { findOne: jest.fn(async () => user), save } as any;
  const service = new (UsersService as any)(repo, {}, {}, {});
  return { service, save, repo };
}

describe('UsersService.updateProfile — F-AUTH-PWD (régression audit 2026-11-16)', () => {
  it('REFUSE le changement de mot de passe SANS mot de passe actuel (400)', async () => {
    const hash = await bcrypt.hash('old-secret', 10);
    const { service, save } = build({ id: 'u1', passwordHash: hash });
    await expect(
      service.updateProfile('u1', { password: 'new-secret' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(save).not.toHaveBeenCalled();
  });

  it('REFUSE avec un mauvais mot de passe actuel (400)', async () => {
    const hash = await bcrypt.hash('old-secret', 10);
    const { service, save } = build({ id: 'u1', passwordHash: hash });
    await expect(
      service.updateProfile('u1', { password: 'new-secret', currentPassword: 'wrong' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(save).not.toHaveBeenCalled();
  });

  it('ACCEPTE avec le bon mot de passe actuel (parcours légitime)', async () => {
    const hash = await bcrypt.hash('old-secret', 10);
    const { service, save } = build({ id: 'u1', passwordHash: hash });
    await service.updateProfile('u1', { password: 'new-secret', currentPassword: 'old-secret' });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('Compte OAuth (sans passwordHash) : peut définir un mot de passe initial', async () => {
    const { service, save } = build({ id: 'u1', passwordHash: null });
    await service.updateProfile('u1', { password: 'first-secret' });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('Mise à jour non liée au mot de passe : inchangée', async () => {
    const { service, save } = build({ id: 'u1', passwordHash: 'x' });
    await service.updateProfile('u1', { firstName: 'Ali' });
    expect(save).toHaveBeenCalledTimes(1);
  });
});
