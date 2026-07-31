/**
 * Sprint F0.1 — E2E du câblage des conditions financières (PostgreSQL réel).
 * PRÉREQUIS : DB_HOST défini. Skip automatique sinon.
 *
 * Vérifie, pour les 4 workflows de création (vendeur / admin / superviseur / huissier) :
 *   création (capture) → lecture → modification AVANT publication → VERROUILLAGE après
 *   publication (figé, immuable). Aucune valeur perdue.
 *
 * Reproduit la chaîne réelle : resolveCreateTerms (comme dans les services de création)
 * → captureSaleTerms (upsert gaté) → lockSaleTerms (publication).
 */
import { DataSource } from 'typeorm';
import { FinancialSettlement } from '../src/modules/financial-settlement/entities/financial-settlement.entity';
import { SaleFinancialTerms } from '../src/modules/financial-settlement/entities/sale-financial-terms.entity';
import { FinancialSettlementAudit } from '../src/modules/financial-settlement/entities/financial-settlement-audit.entity';
import {
  FinancialSettlementService,
  resolveCreateTerms,
} from '../src/modules/financial-settlement/financial-settlement.service';

const HAS_DB = !!process.env.DB_HOST;
const d = HAS_DB ? describe : describe.skip;

d('F0.1 — câblage termes financiers (e2e, PG réel)', () => {
  let ds: DataSource;
  let svc: FinancialSettlementService;

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: 5432,
      username: 'postgres',
      password: 'test',
      database: 'mazadtn',
      entities: [FinancialSettlement, SaleFinancialTerms, FinancialSettlementAudit],
      synchronize: false,
    });
    await ds.initialize();
    await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');
    await ds.synchronize();
    const cfg: any = { isEnabled: () => true, defaultVatRate: () => 19 };
    svc = new FinancialSettlementService(
      ds.getRepository(FinancialSettlement),
      ds.getRepository(SaleFinancialTerms),
      ds.getRepository(FinancialSettlementAudit),
      cfg,
    );
  });

  afterAll(async () => {
    await ds?.destroy();
  });

  const read = (saleId: string) =>
    ds.getRepository(SaleFinancialTerms).findOne({ where: { saleId } });

  it('VENDEUR (volontaire) : forfait 500 → capture, lecture, modif avant publication, verrou', async () => {
    const saleId = 'f0100000-0000-0000-0000-000000000001';
    // 1. Création : résolution comme SellerSpaceService.createSellerSale
    const created = resolveCreateTerms(
      { platformCommissionPercent: 5, bailiffCommissionFixedTtc: 500 },
      'seller',
    );
    await svc.captureSaleTerms(saleId, created, 'seller-1');
    let t = await read(saleId);
    expect(Number(t!.platformCommissionPercent)).toBe(5);
    expect(t!.bailiffCommissionType).toBe('FIXED_TTC');
    expect(Number(t!.bailiffCommissionFixedTtc)).toBe(500);

    // 2. Modification AVANT publication : forfait 750, plateforme 4 %
    const modified = resolveCreateTerms(
      { platformCommissionPercent: 4, bailiffCommissionFixedTtc: 750 },
      'seller',
    );
    await svc.captureSaleTerms(saleId, modified, 'seller-1');
    t = await read(saleId);
    expect(Number(t!.platformCommissionPercent)).toBe(4);
    expect(Number(t!.bailiffCommissionFixedTtc)).toBe(750);
    expect(t!.lockedAt).toBeFalsy();

    // 3. VERROUILLAGE (publication) puis tentative de modification → figé
    await svc.lockSaleTerms(saleId);
    t = await read(saleId);
    expect(t!.lockedAt).toBeTruthy();
    await svc.captureSaleTerms(
      saleId,
      resolveCreateTerms({ platformCommissionPercent: 1 }, 'seller'),
      'seller-1',
    );
    t = await read(saleId);
    expect(Number(t!.platformCommissionPercent)).toBe(4); // inchangé : figé
    expect(Number(t!.bailiffCommissionFixedTtc)).toBe(750); // aucune valeur perdue
  });

  it('ADMIN (volontaire) : MazadTN 0 % → capture, modif, verrou', async () => {
    const saleId = 'f0100000-0000-0000-0000-000000000002';
    await svc.captureSaleTerms(
      saleId,
      resolveCreateTerms({ platformCommissionPercent: 0 }, 'admin'),
      'admin-1',
    );
    let t = await read(saleId);
    expect(Number(t!.platformCommissionPercent)).toBe(0);
    expect(t!.bailiffCommissionType).toBe('NONE');

    await svc.captureSaleTerms(
      saleId,
      resolveCreateTerms({ platformCommissionPercent: 20 }, 'admin'),
      'admin-1',
    );
    t = await read(saleId);
    expect(Number(t!.platformCommissionPercent)).toBe(20);

    await svc.lockSaleTerms(saleId);
    await svc.captureSaleTerms(
      saleId,
      resolveCreateTerms({ platformCommissionPercent: 5 }, 'admin'),
      'admin-1',
    );
    t = await read(saleId);
    expect(Number(t!.platformCommissionPercent)).toBe(20); // figé
  });

  it('SUPERVISEUR (volontaire) : capture + verrou', async () => {
    const saleId = 'f0100000-0000-0000-0000-000000000003';
    await svc.captureSaleTerms(
      saleId,
      resolveCreateTerms(
        { platformCommissionPercent: 5, bailiffCommissionFixedTtc: 0 },
        'supervisor',
      ),
      'supervisor-1',
    );
    let t = await read(saleId);
    expect(Number(t!.platformCommissionPercent)).toBe(5);
    expect(t!.bailiffCommissionType).toBe('NONE'); // forfait 0 → NONE
    await svc.lockSaleTerms(saleId);
    t = await read(saleId);
    expect(t!.lockedAt).toBeTruthy();
  });

  it('HUISSIER (BAILIFF_CREATED) : PERCENT_TTC 10 % → capture, modif 25 %+justif, verrou', async () => {
    const saleId = 'f0100000-0000-0000-0000-000000000004';
    await svc.captureSaleTerms(
      saleId,
      resolveCreateTerms(
        {
          platformCommissionPercent: 5,
          bailiffCommissionType: 'PERCENT_TTC',
          bailiffCommissionPercent: 10,
        },
        'bailiff',
      ),
      'bailiff-1',
    );
    let t = await read(saleId);
    expect(t!.bailiffCommissionType).toBe('PERCENT_TTC');
    expect(Number(t!.bailiffCommissionPercent)).toBe(10);

    // Modification avant publication : 25 % (justification requise côté validation)
    await svc.captureSaleTerms(
      saleId,
      resolveCreateTerms(
        {
          platformCommissionPercent: 5,
          bailiffCommissionType: 'PERCENT_TTC',
          bailiffCommissionPercent: 25,
          bailiffCommissionJustification: 'Gros lot judiciaire.',
        },
        'bailiff',
      ),
      'bailiff-1',
    );
    t = await read(saleId);
    expect(Number(t!.bailiffCommissionPercent)).toBe(25);

    await svc.lockSaleTerms(saleId);
    await svc.captureSaleTerms(
      saleId,
      resolveCreateTerms(
        {
          platformCommissionPercent: 5,
          bailiffCommissionType: 'PERCENT_TTC',
          bailiffCommissionPercent: 5,
        },
        'bailiff',
      ),
      'bailiff-1',
    );
    t = await read(saleId);
    expect(Number(t!.bailiffCommissionPercent)).toBe(25); // figé après publication
  });

  it('flag OFF : captureSaleTerms est un no-op (aucune écriture)', async () => {
    const offCfg: any = { isEnabled: () => false, defaultVatRate: () => 19 };
    const offSvc = new FinancialSettlementService(
      ds.getRepository(FinancialSettlement),
      ds.getRepository(SaleFinancialTerms),
      ds.getRepository(FinancialSettlementAudit),
      offCfg,
    );
    const saleId = 'f0100000-0000-0000-0000-0000000000ff';
    const r = await offSvc.captureSaleTerms(
      saleId,
      resolveCreateTerms({ platformCommissionPercent: 5 }, 'admin'),
      'x',
    );
    expect(r).toBeNull();
    expect(await read(saleId)).toBeNull();
  });
});
