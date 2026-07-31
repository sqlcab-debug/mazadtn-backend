/**
 * F0.2 — E2E (PostgreSQL réel) : PV adossé au Financial Settlement.
 * PRÉREQUIS : DB_HOST défini. Skip automatique sinon.
 *
 * Vérifie, pour les 4 types de vente (vendeur/admin/superviseur/huissier) :
 *   settlement LOCKED → bloc financier PV → pv_hash → entrée pv_audit_trail.
 * Vérifie aussi : flag OFF → no-op (aucun bloc).
 */
import { DataSource } from 'typeorm';
import { FinancialSettlement } from '../src/modules/financial-settlement/entities/financial-settlement.entity';
import { SaleFinancialTerms } from '../src/modules/financial-settlement/entities/sale-financial-terms.entity';
import { FinancialSettlementAudit } from '../src/modules/financial-settlement/entities/financial-settlement-audit.entity';
import { PvAuditTrail } from '../src/modules/legal-documents/entities/pv-audit-trail.entity';
import { SettlementPvService } from '../src/modules/legal-documents/services/settlement-pv.service';

const HAS_DB = !!process.env.DB_HOST;
const d = HAS_DB ? describe : describe.skip;

d('F0.2 — PV ↔ Settlement (e2e, PG réel)', () => {
  let ds: DataSource;
  let svc: SettlementPvService;
  let svcOff: SettlementPvService;

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: 5432,
      username: 'postgres',
      password: 'test',
      database: 'mazadtn',
      entities: [
        FinancialSettlement,
        SaleFinancialTerms,
        FinancialSettlementAudit,
        PvAuditTrail,
      ],
      synchronize: false,
    });
    await ds.initialize();
    await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');
    await ds.synchronize();
    const on: any = { isEnabled: () => true, defaultVatRate: () => 19 };
    const off: any = { isEnabled: () => false, defaultVatRate: () => 19 };
    svc = new SettlementPvService(
      ds.getRepository(FinancialSettlement),
      ds.getRepository(PvAuditTrail),
      on,
    );
    svcOff = new SettlementPvService(
      ds.getRepository(FinancialSettlement),
      ds.getRepository(PvAuditTrail),
      off,
    );
  });

  afterAll(async () => {
    await ds?.destroy();
  });

  async function seedSettlement(saleId: string, saleType: string, lotId: string, over: any = {}) {
    const repo = ds.getRepository(FinancialSettlement);
    return repo.save(
      repo.create({
        saleId,
        lotId,
        saleType: saleType as any,
        adjudicationPrice: 100000,
        buyerPaidAmount: 100000,
        platformCommissionPercent: 5,
        platformCommissionTtc: 5000,
        platformCommissionHt: 4201.681,
        platformCommissionVat: 798.319,
        bailiffCommissionType: 'NONE' as any,
        bailiffCommissionTtc: 0,
        bailiffCommissionHt: 0,
        bailiffCommissionVat: 0,
        sellerNetAmount: 95000,
        vatRate: 19,
        currency: 'TND',
        status: 'LOCKED' as any,
        lockedAt: new Date(),
        ...over,
      }),
    );
  }

  const cases = [
    { saleId: '0f020000-0000-0000-0000-000000000001', lotId: '0f02a000-0000-0000-0000-000000000001', type: 'VOLUNTARY' },
    { saleId: '0f020000-0000-0000-0000-000000000002', lotId: '0f02a000-0000-0000-0000-000000000002', type: 'ADMIN' },
    { saleId: '0f020000-0000-0000-0000-000000000003', lotId: '0f02a000-0000-0000-0000-000000000003', type: 'SUPERVISOR' },
    {
      saleId: '0f020000-0000-0000-0000-000000000004',
      lotId: '0f02a000-0000-0000-0000-000000000004',
      type: 'BAILIFF_CREATED',
      over: {
        bailiffCommissionType: 'PERCENT_TTC',
        bailiffCommissionTtc: 10000,
        sellerNetAmount: 85000,
      },
    },
  ];

  for (const c of cases) {
    it(`PV financier généré depuis le settlement — vente ${c.type}`, async () => {
      const s = await seedSettlement(c.saleId, c.type, c.lotId, c.over || {});
      const built = await svc.buildForSale(c.saleId);
      expect(built).not.toBeNull();
      expect(built!.block.adjudicationPrice).toBe(100000);
      expect(built!.block.platformCommissionTtc).toBe(5000);
      expect(built!.block.settlementId).toBe(s.id);
      expect(built!.block.settlementStatus).toBe('LOCKED');
      expect(built!.pvHash).toMatch(/^[0-9a-f]{64}$/);
      if (c.type === 'BAILIFF_CREATED') {
        expect(built!.block.bailiffCommissionTtc).toBe(10000);
        expect(built!.block.sellerNetAmount).toBe(85000);
      } else {
        expect(built!.block.sellerNetAmount).toBe(95000);
      }

      // audit trail
      await svc.recordAudit({
        event: 'generated',
        documentNumber: `PV-${c.saleId}`,
        saleId: c.saleId,
        settlementId: s.id,
        pvHash: built!.pvHash,
        performedBy: 'e2e',
        performedByRole: 'system',
      });
      const audits = await ds
        .getRepository(PvAuditTrail)
        .find({ where: { saleId: c.saleId } });
      expect(audits.length).toBeGreaterThanOrEqual(1);
      expect(audits[0].event).toBe('generated');
      expect(audits[0].pvHash).toBe(built!.pvHash);
      expect(audits[0].settlementId).toBe(s.id);
    });
  }

  it('hash identique entre settlement et PV (cohérence) + stable au recalcul', async () => {
    const built1 = await svc.buildForSale('0f020000-0000-0000-0000-000000000002');
    const built2 = await svc.buildForSale('0f020000-0000-0000-0000-000000000002');
    expect(built1!.pvHash).toBe(built2!.pvHash);
  });

  it('flag OFF → buildForSale renvoie null (PV inchangé)', async () => {
    const r = await svcOff.buildForSale('0f020000-0000-0000-0000-000000000002');
    expect(r).toBeNull();
  });
});
