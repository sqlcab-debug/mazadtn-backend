import { PaymentsService } from './payments.service';

/**
 * Réconciliation paiements — isolation par lot : un lot en échec (ex. violation
 * de contrainte au save) ne doit PAS interrompre le balayage. Régression du bug
 * « lot adjugé hors clôture de vente sans ligne de paiement » (2026-07-19) :
 * un filet qui s'arrête au 1er échec laisserait les lots suivants non réconciliés.
 */
describe('PaymentsService.syncFromSoldLots — isolation par lot', () => {
  const lot = (id: string) => ({
    id,
    title: `Lot ${id}`,
    currentPrice: 100,
    startingPrice: 10,
    reservePrice: null, // réserve nulle → réputée atteinte
    buyerFeePercent: 0,
    lotNumber: id,
    endsAt: null,
  });

  function makeService(saveImpl: (p: any) => Promise<any>) {
    const lotsRepo = { find: jest.fn().mockResolvedValue([lot('a'), lot('b'), lot('c')]) };
    const paymentsRepo = {
      findOne: jest.fn().mockResolvedValue(null),        // aucun paiement existant
      create: jest.fn().mockImplementation((d) => d),
      save: jest.fn().mockImplementation(saveImpl),
    };
    const bidsRepo = { findOne: jest.fn().mockResolvedValue(null) };
    const email = {} as any;
    // PALIER 2.8 — clôture atomique : mock dataSource.transaction (manager → paymentsRepo).
    const dataSource = {
      transaction: async (cb: any) => cb({ getRepository: () => paymentsRepo }),
    } as any;
    const svc = new PaymentsService(paymentsRepo as any, lotsRepo as any, bidsRepo as any, email, dataSource);
    return { svc, paymentsRepo };
  }

  it('un save en échec n’interrompt pas le balayage (created=2, failed=1, 3 lots tentés)', async () => {
    const { svc, paymentsRepo } = makeService(async (p: any) => {
      if (p.lotId === 'b') throw new Error('duplicate invoice_number');
      return p;
    });

    const res = await svc.syncFromSoldLots();

    expect(res.created).toBe(2);
    expect(res.failed).toBe(1);
    expect(res.skipped).toBe(0);
    // Les 3 lots ont été tentés (le lot 'c' APRÈS l'échec de 'b') → pas d'arrêt prématuré.
    expect(paymentsRepo.save).toHaveBeenCalledTimes(3);
  });

  it('cas nominal : tous créés (created=3, failed=0)', async () => {
    const { svc } = makeService(async (p: any) => p);
    const res = await svc.syncFromSoldLots();
    expect(res).toEqual({ created: 3, skipped: 0, failed: 0 });
  });
});
