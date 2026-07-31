import { PaymentsService } from './payments.service';

/**
 * PALIER 2.8 — Clôture financière ATOMIQUE. Vérifie : transaction unique,
 * EntityManager (aucun repository global en écriture), rollback / fail-closed,
 * idempotence, buyer fee 0.
 */
const LOT = {
  id: 'lot-1', title: 'Lot', currentPrice: 1000, startingPrice: 10,
  reservePrice: null, lotNumber: '1', endsAt: null, category_id: 'cat-1',
};

function build(opts: {
  v2Official?: boolean;
  v2Resolve?: any;
  settlementImpl?: (...a: any[]) => any;
  paymentSaveImpl?: (p: any) => any;
  inTxExisting?: any;
}) {
  const globalPaymentsRepo = { findOne: jest.fn().mockResolvedValue(null), create: jest.fn((d) => d), save: jest.fn() };
  const lotsRepo: any = {}; const bidsRepo: any = {}; const email: any = {};

  const mgrPaymentRepo = {
    findOne: jest.fn().mockResolvedValue(opts.inTxExisting ?? null),
    create: jest.fn((d) => d),
    save: jest.fn(opts.paymentSaveImpl ?? (async (p: any) => ({ id: 'pay-1', ...p }))),
  };
  const manager = { getRepository: jest.fn(() => mgrPaymentRepo) };
  const dataSource: any = { transaction: jest.fn(async (cb: any) => cb(manager)) };

  const financialSettlement: any = {
    createSettlementForLot: jest.fn(
      opts.settlementImpl ??
        (async () => ({ platformCommissionPercent: 5, platformCommissionTtc: 50, platformCommissionVat: 7.983, sellerNetAmount: 950 })),
    ),
  };
  const commissionEngine: any = {
    isV2Official: jest.fn().mockReturnValue(!!opts.v2Official),
    resolveSellerCommissionRule: jest.fn().mockResolvedValue(
      opts.v2Resolve ?? { resolutionType: 'GLOBAL', source: 'global', sellerRatePercent: 5, ruleId: 1, defaultConflict: false },
    ),
    shadowCompareSellerCommission: jest.fn().mockResolvedValue(null),
  };

  const svc = new PaymentsService(
    globalPaymentsRepo as any, lotsRepo, bidsRepo, email, dataSource, commissionEngine, financialSettlement,
  );
  return { svc, dataSource, manager, mgrPaymentRepo, globalPaymentsRepo, financialSettlement, commissionEngine };
}

describe('PALIER 2.8 — clôture financière atomique', () => {
  it('ATOMIC-01 — succès : settlement + payment dans UNE transaction', async () => {
    const t = build({});
    const r = await t.svc.createFromLot(LOT, null);
    expect(t.dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(t.financialSettlement.createSettlementForLot).toHaveBeenCalledTimes(1);
    expect(t.mgrPaymentRepo.save).toHaveBeenCalledTimes(1);
    expect(r?.id).toBe('pay-1');
  });

  it('ATOMIC-02 — EntityManager utilisé, AUCUNE écriture par repository global', async () => {
    const t = build({});
    await t.svc.createFromLot(LOT, null);
    expect(t.manager.getRepository).toHaveBeenCalled();
    expect(t.globalPaymentsRepo.save).not.toHaveBeenCalled(); // pas d'écriture hors transaction
  });

  it('ATOMIC-03 — le settlement reçoit le manager transactionnel', async () => {
    const t = build({});
    await t.svc.createFromLot(LOT, null);
    const args = t.financialSettlement.createSettlementForLot.mock.calls[0];
    expect(args[4]).toBe(t.manager); // 5e arg = EntityManager
  });

  it('ATOMIC-04 — erreur settlement → ROLLBACK (payment jamais sauvé)', async () => {
    const t = build({ settlementImpl: async () => { throw new Error('DB settlement'); } });
    await expect(t.svc.createFromLot(LOT, null)).rejects.toThrow('DB settlement');
    expect(t.mgrPaymentRepo.save).not.toHaveBeenCalled(); // aucune écriture partielle
  });

  it('ATOMIC-05 — erreur payment → transaction rejetée (rollback DB réel)', async () => {
    const t = build({ paymentSaveImpl: async () => { throw new Error('DB payment'); } });
    await expect(t.svc.createFromLot(LOT, null)).rejects.toThrow('DB payment');
  });

  it('ATOMIC-06 — idempotence : payment existant dans la transaction → renvoyé, rien créé', async () => {
    const t = build({ inTxExisting: { id: 'existing', lotId: 'lot-1' } });
    const r = await t.svc.createFromLot(LOT, null);
    expect(r?.id).toBe('existing');
    expect(t.financialSettlement.createSettlementForLot).not.toHaveBeenCalled();
    expect(t.mgrPaymentRepo.save).not.toHaveBeenCalled();
  });

  it('ATOMIC-07 — V2 officiel + résolution impossible → FAIL-CLOSED (null, aucune transaction)', async () => {
    const t = build({ v2Official: true, v2Resolve: { resolutionType: 'NONE', source: 'none', defaultConflict: false } });
    const r = await t.svc.createFromLot(LOT, null);
    expect(r).toBeNull();
    expect(t.dataSource.transaction).not.toHaveBeenCalled(); // aucune écriture tentée
  });

  it('ATOMIC-08 — V2 officiel : le taux V2 est passé au settlement (opts.engine=V2)', async () => {
    const t = build({ v2Official: true });
    await t.svc.createFromLot(LOT, null);
    const opts = t.financialSettlement.createSettlementForLot.mock.calls[0][3];
    expect(opts.engine).toBe('V2');
    expect(opts.officialSellerRatePercent).toBe(5);
    expect(opts.ruleSource).toBe('GLOBAL');
  });

  it('ATOMIC-09 — F0 par défaut (V2 OFF) : opts undefined (rétrocompat exacte)', async () => {
    const t = build({ v2Official: false });
    await t.svc.createFromLot(LOT, null);
    expect(t.financialSettlement.createSettlementForLot.mock.calls[0][3]).toBeUndefined();
  });

  it('ATOMIC-10 — buyer fee 0 : total acheteur = prix adjugé', async () => {
    const t = build({});
    await t.svc.createFromLot(LOT, null);
    const paymentArg = t.mgrPaymentRepo.save.mock.calls[0][0];
    expect(paymentArg.totalAmount).toBe(1000); // = adjudication, aucun frais acheteur
    expect(paymentArg.adjudicationPrice).toBe(1000);
  });

  it('ATOMIC-11 — shadow post-commit non bloquant (échec shadow n\'annule pas le paiement)', async () => {
    const t = build({});
    t.commissionEngine.shadowCompareSellerCommission.mockRejectedValue(new Error('shadow boom'));
    const r = await t.svc.createFromLot(LOT, null);
    expect(r?.id).toBe('pay-1'); // paiement bien créé malgré l'échec du comparateur
  });
});
