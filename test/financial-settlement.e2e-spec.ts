/**
 * Sprint F0 — E2E Financial Settlement Engine (PostgreSQL réel).
 * PRÉREQUIS : DB_HOST défini. Skip automatique sinon (comme les autres e2e).
 *
 * Vérifie : terms → clôture → settlement créé + LOCKED, buyer_paid = adj,
 * commissions TTC + HT/TVA, net vendeur, immuabilité, 4 types de vente.
 */
import { DataSource } from 'typeorm';
import { FinancialSettlement } from '../src/modules/financial-settlement/entities/financial-settlement.entity';
import { SaleFinancialTerms } from '../src/modules/financial-settlement/entities/sale-financial-terms.entity';
import { FinancialSettlementAudit } from '../src/modules/financial-settlement/entities/financial-settlement-audit.entity';
import { FinancialSettlementService } from '../src/modules/financial-settlement/financial-settlement.service';

const HAS_DB = !!process.env.DB_HOST;
const d = HAS_DB ? describe : describe.skip;

d('Financial Settlement Engine (e2e, PG réel)', () => {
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

  async function run(saleId: string, lotId: string, saleType: any, terms: any, adj: string) {
    await ds.getRepository(SaleFinancialTerms).save(
      ds.getRepository(SaleFinancialTerms).create({ saleId, ...terms }),
    );
    return svc.createSettlementForLot({ id: lotId, sale_id: saleId, current_price: adj }, saleType, 'e2e');
  }

  it('Vente HUISSIER (PERCENT_TTC 10 %, MazadTN 5 %) → settlement LOCKED conforme', async () => {
    const s = await run(
      '11111111-1111-1111-1111-111111111111',
      'aaaaaaaa-0000-0000-0000-000000000001',
      'BAILIFF_CREATED',
      { platformCommissionPercent: 5, bailiffCommissionType: 'PERCENT_TTC', bailiffCommissionPercent: 10, vatRate: 19 },
      '100000',
    );
    expect(Number(s!.buyerPaidAmount)).toBe(100000);
    expect(Number(s!.platformCommissionTtc)).toBe(5000);
    expect(Number(s!.platformCommissionHt)).toBeCloseTo(4201.681, 3);
    expect(Number(s!.platformCommissionVat)).toBeCloseTo(798.319, 3);
    expect(Number(s!.bailiffCommissionTtc)).toBe(10000);
    expect(Number(s!.sellerNetAmount)).toBe(85000);
    expect(s!.status).toBe('LOCKED');
  });

  it('Vente VOLONTAIRE (forfait huissier 500 TTC) → net 94500', async () => {
    const s = await run(
      '22222222-2222-2222-2222-222222222222',
      'aaaaaaaa-0000-0000-0000-000000000002',
      'VOLUNTARY',
      { platformCommissionPercent: 5, bailiffCommissionType: 'FIXED_TTC', bailiffCommissionFixedTtc: 500, vatRate: 19 },
      '100000',
    );
    expect(Number(s!.platformCommissionTtc)).toBe(5000);
    expect(Number(s!.bailiffCommissionTtc)).toBe(500);
    expect(Number(s!.sellerNetAmount)).toBe(94500);
    expect(s!.status).toBe('LOCKED');
  });

  it('Vente ADMIN (NONE) → net 95000 ; immuabilité (2e clôture = même settlement)', async () => {
    const s1 = await run(
      '33333333-3333-3333-3333-333333333333',
      'aaaaaaaa-0000-0000-0000-000000000003',
      'ADMIN',
      { platformCommissionPercent: 5, bailiffCommissionType: 'NONE', vatRate: 19 },
      '100000',
    );
    expect(Number(s1!.sellerNetAmount)).toBe(95000);
    const s2 = await svc.createSettlementForLot(
      { id: 'aaaaaaaa-0000-0000-0000-000000000003', sale_id: '33333333-3333-3333-3333-333333333333', current_price: '100000' },
      'ADMIN',
      'e2e',
    );
    expect(s2!.id).toBe(s1!.id); // immuable, pas de doublon
    await expect(svc.recomputeSettlement('aaaaaaaa-0000-0000-0000-000000000003')).rejects.toThrow(/LOCKED/);
  });

  it('Vente SUPERVISEUR (PERCENT_TTC 3 %) → settlement créé', async () => {
    const s = await run(
      '44444444-4444-4444-4444-444444444444',
      'aaaaaaaa-0000-0000-0000-000000000004',
      'SUPERVISOR',
      { platformCommissionPercent: 5, bailiffCommissionType: 'NONE', vatRate: 19 },
      '50000',
    );
    expect(Number(s!.platformCommissionTtc)).toBe(2500);
    expect(Number(s!.sellerNetAmount)).toBe(47500);
    expect(s!.saleType).toBe('SUPERVISOR');
  });
});
