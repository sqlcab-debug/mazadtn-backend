import { ForbiddenException } from '@nestjs/common';
import { LegalService } from './legal.service';

/**
 * Instancie le service avec un reviewRepo mocké. `save` lève une sentinelle :
 * atteindre `save` prouve que le garde « huissier assigné » a été franchi.
 */
function makeService(review: any) {
  const s = new (LegalService as any)();
  (s as any).actorIdOf = (a: any) => a?.sub ?? a?.id ?? null;
  (s as any).reviewRepo = {
    createQueryBuilder: () => ({
      where() { return this; },
      andWhere() { return this; },
      orderBy() { return this; },
      getOne: async () => review,
    }),
    save: jest.fn(() => {
      throw new Error('REACHED_SAVE');
    }),
  };
  return s;
}

describe('LegalService.resubmit — F-AUTHZ-LEGAL (régression audit 2026-11-16)', () => {
  it('REFUSE un huissier NON assigné (403)', async () => {
    const s = makeService({ id: 'rev', status: 'assigned', bailiffId: 'huissier-A' });
    await expect(
      s.resubmit({ saleId: 'sale-x', actor: { sub: 'huissier-B', role: 'bailiff' } }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("AUTORISE l'huissier assigné (garde franchi → atteint save)", async () => {
    const s = makeService({ id: 'rev', status: 'assigned', bailiffId: 'huissier-A' });
    await expect(
      s.resubmit({ saleId: 'sale-x', actor: { sub: 'huissier-A', role: 'bailiff' } }),
    ).rejects.toThrow('REACHED_SAVE');
  });

  it('AUTORISE un admin non assigné (séparation des pouvoirs préservée)', async () => {
    const s = makeService({ id: 'rev', status: 'assigned', bailiffId: 'huissier-A' });
    await expect(
      s.resubmit({ saleId: 'sale-x', actor: { sub: 'admin1', role: 'admin' } }),
    ).rejects.toThrow('REACHED_SAVE');
  });
});
