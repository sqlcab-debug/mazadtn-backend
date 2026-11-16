import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { SaleRegistrationsService } from './sale-registrations.service';

/** Mocke le seul dépendance (DataSource) utilisée par les méthodes testées. */
function svc(query: jest.Mock) {
  return new SaleRegistrationsService({ query } as any);
}

describe('SaleRegistrationsService — régressions audit sécurité 2026-11-16', () => {
  const OLD_FLAG = process.env.ONLINE_PAYMENT_ENABLED;
  afterEach(() => {
    if (OLD_FLAG === undefined) delete process.env.ONLINE_PAYMENT_ENABLED;
    else process.env.ONLINE_PAYMENT_ENABLED = OLD_FLAG;
  });

  // ── F-AUTHZ-REG : scoping propriétaire de getRegistrationsForSale ──
  describe('F-AUTHZ-REG — getRegistrationsForSale', () => {
    it('REFUSE un vendeur NON propriétaire de la vente (403) et ne lit aucune inscription', async () => {
      const query = jest.fn().mockResolvedValueOnce([]); // requête "owns" → vide
      await expect(
        svc(query).getRegistrationsForSale('sale-x', { userId: 'seller-1', role: 'seller' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(query).toHaveBeenCalledTimes(1); // n'exécute PAS la requête de données
    });

    it('AUTORISE le vendeur propriétaire et renvoie les inscriptions', async () => {
      const query = jest
        .fn()
        .mockResolvedValueOnce([{ ok: 1 }]) // owns → propriétaire
        .mockResolvedValueOnce([{ id: 'r1', buyer_email: 'a@b.c' }]); // rows
      const out = await svc(query).getRegistrationsForSale('sale-x', {
        userId: 'owner',
        role: 'seller',
      });
      expect(Array.isArray(out)).toBe(true);
      expect(out).toHaveLength(1);
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('ADMIN : accès global sans vérification de propriété', async () => {
      const query = jest.fn().mockResolvedValueOnce([{ id: 'r1' }]); // rows direct
      const out = await svc(query).getRegistrationsForSale('sale-x', {
        userId: 'admin',
        role: 'admin',
      });
      expect(out).toHaveLength(1);
      expect(query).toHaveBeenCalledTimes(1); // pas de requête "owns"
    });
  });

  // ── F-PAY-1 : payCaution n'auto-approuve plus sans encaissement réel ──
  describe('F-PAY-1 — payCaution', () => {
    it('ONLINE_PAYMENT_ENABLED non "true" → 400 et AUCUN passage à approved', async () => {
      delete process.env.ONLINE_PAYMENT_ENABLED;
      const query = jest.fn().mockResolvedValueOnce([{ status: 'pending_payment' }]); // SELECT reg
      await expect(
        svc(query).payCaution('sale-x', 'buyer', { payment_method: 'card' } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(query).toHaveBeenCalledTimes(1); // l'UPDATE 'approved' n'a PAS été exécuté
    });
  });
});
