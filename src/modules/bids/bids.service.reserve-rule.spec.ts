/**
 * Règle réserve/meneur (2026-11) — orchestration dans BidsService.create.
 * Transaction + verrou mockés (le verrou PostgreSQL réel est inchangé : la garde
 * s'exécute DANS la transaction verrouillée, un throw = rollback sans écriture).
 * Couvre T1a/b, T2, T3, T4a/b, T7, T9 + non-régression du chemin tiers (T5/T6/T10).
 */
import { ForbiddenException } from '@nestjs/common';
import { BidsService } from './bids.service';
import { Lot } from '../lots/entities/lot.entity';
import { Bid } from './entities/bid.entity';

const LEADER = 'leader-uuid-0000';
const THIRD = 'third-uuid-0000';
const SELLER_USER = 'seller-uuid-0000';

function thenable() { return { catch: () => undefined } as any; }

function makeDeps(opts: {
  lot: any;
  existingWinning: any;
  saleKycMode?: string;
}) {
  const lotRepo: any = {
    __lot: { ...opts.lot },
    createQueryBuilder: jest.fn(() => ({
      setLock: () => ({ where: () => ({ getOne: async () => lotRepo.__lot }) }),
    })),
    save: jest.fn(async (l: any) => l),
  };
  const bidRepo: any = {
    findOne: jest.fn(async () => (opts.existingWinning ? { ...opts.existingWinning } : null)),
    create: jest.fn((b: any) => ({ ...b })),
    save: jest.fn(async (b: any) => ({ id: b.id || 'bid-' + Math.random().toString(36).slice(2, 8), ...b })),
  };
  const manager: any = {
    getRepository: (e: any) => (e === Lot ? lotRepo : bidRepo),
    query: jest.fn(async (sql: string) => {
      if (/FROM mazadtn\.sellers WHERE id/.test(sql)) return []; // pas vendeur
      if (/sale_registrations/.test(sql)) return [{ status: 'approved' }];
      if (/FROM mazadtn\.users WHERE id/.test(sql)) return [{ phone: '+21620000000' }];
      if (/kyc\.required_for_bidding/.test(sql)) return []; // global KYC off
      if (/kyc_mode FROM mazadtn\.sales/.test(sql)) return [{ kyc_mode: opts.saleKycMode ?? 'not_required' }];
      return [];
    }),
  };
  const dataSource: any = {
    transaction: jest.fn(async (_iso: string, cb: any) => cb(manager)),
    query: jest.fn(async (sql: string) => {
      if (/status FROM mazadtn\.sales/.test(sql)) return [{ status: 'active' }]; // vente non annulée
      return [];
    }),
  };
  const activityLogsService: any = { create: jest.fn(() => thenable()) };
  const emailService: any = {
    sendHighestBidderNotification: jest.fn(() => thenable()),
    sendOutbidNotification: jest.fn(() => thenable()),
  };
  const bidsGateway: any = { emitBidCreated: jest.fn(), emitLotUpdated: jest.fn() };
  const eventEmitter: any = { emit: jest.fn() };
  const svc = new BidsService(bidRepo, lotRepo, dataSource, activityLogsService, emailService, bidsGateway, eventEmitter);
  return { svc, lotRepo, bidRepo, bidsGateway, emailService };
}

const lotBase = {
  id: 'lot-uuid-0000', sellerId: 'seller-id-0000', saleId: 'sale-uuid-0000', status: 'active',
  startingPrice: '100', bidIncrementAmount: '10', endsAt: new Date(Date.now() + 86400000),
  autoExtendMinutes: null, title: 'Lot',
};
const winningBase = {
  id: 'win-0', lotId: 'lot-uuid-0000', bidderUserId: LEADER, amount: '400',
  userEmail: 'leader@test', userName: 'Leader', isProxy: false, maxProxyAmount: null, status: 'winning',
  bidTime: new Date(Date.now() - 1000),
};
const actorLeader = { sub: LEADER, email: 'leader@test', role: 'buyer' };
const actorThird = { sub: THIRD, email: 'third@test', role: 'buyer' };

describe('BidsService.create — règle réserve/meneur', () => {
  it('T4a : réserve atteinte, meneur hausse MANUELLE → 403, aucune écriture', async () => {
    const { svc, lotRepo, bidRepo } = makeDeps({
      lot: { ...lotBase, currentPrice: '500', bidCount: 1, reservePrice: '500' },
      existingWinning: { ...winningBase, amount: '500' },
    });
    await expect(svc.create({ lotId: lotBase.id, amount: 550 }, actorLeader)).rejects.toBeInstanceOf(ForbiddenException);
    expect(bidRepo.save).not.toHaveBeenCalled();
    expect(lotRepo.save).not.toHaveBeenCalled();
  });

  it('T4b : réserve atteinte, meneur hausse de PLAFOND → 403, aucune écriture', async () => {
    const { svc, bidRepo, lotRepo } = makeDeps({
      lot: { ...lotBase, currentPrice: '500', bidCount: 1, reservePrice: '500' },
      existingWinning: { ...winningBase, amount: '500' },
    });
    await expect(svc.create({ lotId: lotBase.id, amount: 500, isProxy: true, maxProxyAmount: 900 }, actorLeader)).rejects.toBeInstanceOf(ForbiddenException);
    expect(bidRepo.save).not.toHaveBeenCalled();
    expect(lotRepo.save).not.toHaveBeenCalled();
  });

  it('T1b : sous réserve, meneur hausse MANUELLE → prix relevé, nouvelle ligne, ancienne outbid, plafond préservé, PAS de notif dépassé', async () => {
    const { svc, bidRepo, lotRepo, emailService } = makeDeps({
      lot: { ...lotBase, currentPrice: '400', bidCount: 1, reservePrice: '500' },
      existingWinning: { ...winningBase, isProxy: true, maxProxyAmount: '700' }, // plafond existant 700
    });
    const res = await svc.create({ lotId: lotBase.id, amount: 450 }, actorLeader);
    expect(res.currentPrice).toBe('450');
    expect(res.proxyOutcome.youLead).toBe(true);
    // ancienne gagnante → outbid ; nouvelle ligne winning créée
    expect(bidRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'outbid' }));
    // plafond déjà enregistré (700) PRÉSERVÉ (≥ nouveau montant 450)
    expect(bidRepo.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'winning', amount: '450', maxProxyAmount: '700' }));
    expect(lotRepo.save).toHaveBeenCalled();
    // le meneur ne reçoit PAS de notification « vous avez été dépassé »
    expect(emailService.sendOutbidNotification).not.toHaveBeenCalled();
  });

  it('T1a : sous réserve, meneur hausse de PLAFOND → cap MAJ, prix INCHANGÉ, silencieux', async () => {
    const { svc, bidRepo, bidsGateway } = makeDeps({
      lot: { ...lotBase, currentPrice: '400', bidCount: 1, reservePrice: '500' },
      existingWinning: { ...winningBase, isProxy: true, maxProxyAmount: '600' },
    });
    const res = await svc.create({ lotId: lotBase.id, amount: 400, isProxy: true, maxProxyAmount: 800 }, actorLeader);
    expect(res.currentPrice).toBe('400'); // prix effectif inchangé
    expect(res.proxyOutcome.capRaisedTo).toBe(800);
    expect(bidRepo.save).toHaveBeenCalledWith(expect.objectContaining({ maxProxyAmount: '800', status: 'winning' }));
    expect(bidRepo.create).not.toHaveBeenCalled();         // pas de nouvelle ligne
    expect(bidsGateway.emitLotUpdated).not.toHaveBeenCalled(); // silencieux (rien n'a bougé)
  });

  it('T1a-bis : plafond non supérieur à l\'actuel → 400, aucune écriture', async () => {
    const { svc, bidRepo } = makeDeps({
      lot: { ...lotBase, currentPrice: '400', bidCount: 1, reservePrice: '500' },
      existingWinning: { ...winningBase, isProxy: true, maxProxyAmount: '600' },
    });
    await expect(svc.create({ lotId: lotBase.id, amount: 400, isProxy: true, maxProxyAmount: 600 }, actorLeader)).rejects.toThrow();
    expect(bidRepo.save).not.toHaveBeenCalled();
  });

  it('T2 : franchissement EXACT de la réserve par le meneur → autorisé', async () => {
    const { svc } = makeDeps({
      lot: { ...lotBase, currentPrice: '490', bidCount: 1, reservePrice: '500' },
      existingWinning: { ...winningBase, amount: '490' },
    });
    const res = await svc.create({ lotId: lotBase.id, amount: 500 }, actorLeader);
    expect(res.currentPrice).toBe('500');
  });

  it('T3 : DÉPASSEMENT de la réserve par le meneur (état avant < réserve) → autorisé', async () => {
    const { svc } = makeDeps({
      lot: { ...lotBase, currentPrice: '490', bidCount: 1, reservePrice: '500' },
      existingWinning: { ...winningBase, amount: '490' },
    });
    const res = await svc.create({ lotId: lotBase.id, amount: 520 }, actorLeader);
    expect(res.currentPrice).toBe('520');
  });

  it('T7 : plafond privé > réserve mais prix effectif < réserve → hausse meneur autorisée', async () => {
    const { svc } = makeDeps({
      lot: { ...lotBase, currentPrice: '400', bidCount: 1, reservePrice: '500' },
      existingWinning: { ...winningBase, isProxy: true, maxProxyAmount: '900' }, // cap 900 > réserve 500
    });
    const res = await svc.create({ lotId: lotBase.id, amount: 450 }, actorLeader); // effectif 400 < 500
    expect(res.currentPrice).toBe('450');
  });

  it('T9 : lot SANS réserve → meneur REFUSÉ (comportement de base PRÉSERVÉ), aucune écriture', async () => {
    const { svc, bidRepo, lotRepo } = makeDeps({
      lot: { ...lotBase, currentPrice: '400', bidCount: 1, reservePrice: null },
      existingWinning: { ...winningBase },
    });
    // La règle « hausse du meneur » ne s'applique qu'aux lots AVEC réserve : sans
    // réserve, le comportement antérieur (refus de l'auto-enchère) est conservé.
    await expect(svc.create({ lotId: lotBase.id, amount: 450 }, actorLeader)).rejects.toThrow(
      /meilleur enchérisseur/,
    );
    expect(bidRepo.save).not.toHaveBeenCalled();
    expect(lotRepo.save).not.toHaveBeenCalled();
  });

  it('T9b : lot réserve=0 → meneur REFUSÉ (traité comme sans réserve)', async () => {
    const { svc, bidRepo } = makeDeps({
      lot: { ...lotBase, currentPrice: '400', bidCount: 1, reservePrice: '0' },
      existingWinning: { ...winningBase },
    });
    await expect(svc.create({ lotId: lotBase.id, amount: 450, isProxy: true, maxProxyAmount: 900 }, actorLeader)).rejects.toThrow(
      /meilleur enchérisseur/,
    );
    expect(bidRepo.save).not.toHaveBeenCalled();
  });

  it('T8-logique : ordre sérialisé (ce que le verrou garantit) — manuelle atteint la réserve, puis 2e hausse du même meneur refusée sans écriture', async () => {
    // 1re requête : meneur à 490 relève manuellement à 500 (= réserve) → autorisé.
    const d1 = makeDeps({
      lot: { ...lotBase, currentPrice: '490', bidCount: 1, reservePrice: '500' },
      existingWinning: { ...winningBase, amount: '490' },
    });
    const r1 = await d1.svc.create({ lotId: lotBase.id, amount: 500 }, actorLeader);
    expect(r1.currentPrice).toBe('500'); // réserve désormais atteinte
    // 2e requête (le verrou l'a fait lire l'état ACTUALISÉ : currentPrice=500) :
    // hausse de plafond concurrente du même meneur → refusée, 0 écriture.
    const d2 = makeDeps({
      lot: { ...lotBase, currentPrice: '500', bidCount: 2, reservePrice: '500' },
      existingWinning: { ...winningBase, amount: '500' },
    });
    await expect(d2.svc.create({ lotId: lotBase.id, amount: 500, isProxy: true, maxProxyAmount: 900 }, actorLeader)).rejects.toBeInstanceOf(ForbiddenException);
    expect(d2.bidRepo.save).not.toHaveBeenCalled();
    expect(d2.lotRepo.save).not.toHaveBeenCalled();
    expect(d2.bidsGateway.emitLotUpdated).not.toHaveBeenCalled();
    expect(d2.emailService.sendOutbidNotification).not.toHaveBeenCalled();
  });

  it('T5/non-régression : un TIERS (≠ meneur) n\'est pas bloqué par la règle meneur même réserve atteinte', async () => {
    const { svc } = makeDeps({
      lot: { ...lotBase, currentPrice: '500', bidCount: 1, reservePrice: '500' },
      existingWinning: { ...winningBase }, // meneur = LEADER
    });
    // Le TIERS pousse au-dessus : chemin normal (resolveProxyBid), pas de ForbiddenException réserve.
    const res = await svc.create({ lotId: lotBase.id, amount: 600 }, actorThird);
    expect(res).toBeDefined();
    expect(res.bidderUserId).toBe(THIRD);
  });
});
