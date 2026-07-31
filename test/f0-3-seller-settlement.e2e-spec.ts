/**
 * F0.3 — E2E (PostgreSQL réel) : État de règlement vendeur.
 * PRÉREQUIS : DB_HOST défini. Skip automatique sinon.
 *
 * Pour 4 types de vente (vendeur/admin/superviseur/huissier) :
 *   settlements LOCKED → document (persisté) → hash → signature → audit.
 */
import { DataSource } from 'typeorm';
import * as crypto from 'node:crypto';
import { FinancialSettlement } from '../src/modules/financial-settlement/entities/financial-settlement.entity';
import { SellerSettlementDocument } from '../src/modules/seller-settlement/entities/seller-settlement-document.entity';
import { SellerSettlementAudit } from '../src/modules/seller-settlement/entities/seller-settlement-audit.entity';
import { LegalSignature } from '../src/modules/legal/entities/legal-signature.entity';
import { SellerSettlementService } from '../src/modules/seller-settlement/seller-settlement.service';

const HAS_DB = !!process.env.DB_HOST;
const d = HAS_DB ? describe : describe.skip;

d('F0.3 — Seller Settlement Statement (e2e, PG réel)', () => {
  let ds: DataSource;
  let svc: SellerSettlementService;
  let pub: crypto.KeyObject;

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
        SellerSettlementDocument,
        SellerSettlementAudit,
        LegalSignature,
      ],
      synchronize: false,
    });
    await ds.initialize();
    await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');
    await ds.synchronize();

    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    pub = publicKey;
    const cryptoStub: any = {
      sign: (payload: any) => {
        const canonical = JSON.stringify(payload);
        return {
          signature: crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKey).toString('base64'),
          payloadHash: crypto.createHash('sha256').update(canonical).digest('hex'),
          algorithm: 'ed25519',
          publicKeyFingerprint: 'test-fp',
        };
      },
    };
    const cfgOn: any = { isEnabled: () => true, defaultVatRate: () => 19 };
    svc = new SellerSettlementService(
      ds.getRepository(FinancialSettlement),
      ds.getRepository(SellerSettlementDocument),
      ds.getRepository(SellerSettlementAudit),
      ds,
      cfgOn,
      cryptoStub,
    );
  });

  afterAll(async () => {
    await ds?.destroy();
  });

  async function seed(saleId: string, lotId: string, saleType: string, over: any = {}) {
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
    { saleId: '00f30000-0000-0000-0000-000000000001', lot: '00f3a000-0000-0000-0000-000000000001', type: 'VOLUNTARY' },
    { saleId: '00f30000-0000-0000-0000-000000000002', lot: '00f3a000-0000-0000-0000-000000000002', type: 'ADMIN' },
    { saleId: '00f30000-0000-0000-0000-000000000003', lot: '00f3a000-0000-0000-0000-000000000003', type: 'SUPERVISOR' },
    {
      saleId: '00f30000-0000-0000-0000-000000000004', lot: '00f3a000-0000-0000-0000-000000000004', type: 'BAILIFF_CREATED',
      over: { bailiffCommissionType: 'PERCENT_TTC', bailiffCommissionTtc: 10000, sellerNetAmount: 85000 },
    },
  ];

  for (const c of cases) {
    it(`document généré depuis le settlement — vente ${c.type}`, async () => {
      const sellerId = '00f3b000-0000-0000-0000-000000000001';
      await seed(c.saleId, c.lot, c.type, c.over || {});
      const built = await svc.buildForSale(c.saleId, {
        sellerId,
        totalLots: 1,
        generatedAt: '2026-06-11T10:00:00.000Z',
      });
      expect(built).not.toBeNull();
      expect(built!.statement.totals.adjudication).toBe(100000);
      expect(built!.statement.totals.platformCommissionTtc).toBe(5000);
      expect(built!.documentHash).toMatch(/^[0-9a-f]{64}$/);
      expect(built!.settlementHash).toMatch(/^[0-9a-f]{64}$/);
      if (c.type === 'BAILIFF_CREATED') {
        expect(built!.statement.totals.sellerNetAmount).toBe(85000);
      } else {
        expect(built!.statement.totals.sellerNetAmount).toBe(95000);
      }

      // Persistance
      const doc = await svc.persistDocument({
        statement: built!.statement,
        settlementHash: built!.settlementHash,
        documentHash: built!.documentHash,
      });
      expect(doc).not.toBeNull();
      expect(doc!.documentHash).toBe(built!.documentHash);

      // Signature Ed25519 → legal_signatures
      const sigId = await svc.signDocument({
        documentId: doc!.id,
        statement: built!.statement,
        documentHash: built!.documentHash,
        actorId: sellerId,
        actorRole: 'seller',
      });
      expect(sigId).not.toBeNull();
      const sigRows = await ds.query(
        `SELECT algorithm, signature FROM mazadtn.legal_signatures WHERE id = $1`,
        [sigId],
      );
      expect(sigRows[0].algorithm).toBe('ed25519');
      expect(String(sigRows[0].signature).length).toBeGreaterThan(20);

      // Audit
      await svc.recordAudit({
        event: 'created',
        documentId: doc!.id,
        saleId: c.saleId,
        sellerId,
        documentHash: built!.documentHash,
        performedBy: 'e2e',
      });
      const audits = await ds.getRepository(SellerSettlementAudit).find({ where: { saleId: c.saleId } });
      expect(audits.length).toBeGreaterThanOrEqual(1);
      expect(audits[0].documentHash).toBe(built!.documentHash);
    });
  }

  it('plusieurs lots → totaux sommés (150000 / net 180000)', async () => {
    const saleId = '00f30000-0000-0000-0000-0000000000aa';
    await seed(saleId, '00f3a000-0000-0000-0000-0000000000a1', 'ADMIN');
    await seed(saleId, '00f3a000-0000-0000-0000-0000000000a2', 'ADMIN', {
      adjudicationPrice: 50000, platformCommissionTtc: 2500, sellerNetAmount: 47500,
    });
    const built = await svc.buildForSale(saleId, { sellerId: 's', totalLots: 2, generatedAt: '2026-06-11T10:00:00.000Z' });
    expect(built!.statement.lots).toHaveLength(2);
    expect(built!.statement.totals.adjudication).toBe(150000);
    expect(built!.statement.totals.sellerNetAmount).toBe(142500);
    expect(built!.statement.soldCount).toBe(2);
  });

  it('flag OFF → buildForSale renvoie null', async () => {
    const cfgOff: any = { isEnabled: () => false };
    const off = new SellerSettlementService(
      ds.getRepository(FinancialSettlement),
      ds.getRepository(SellerSettlementDocument),
      ds.getRepository(SellerSettlementAudit),
      ds,
      cfgOff,
      undefined,
    );
    const r = await off.buildForSale('00f30000-0000-0000-0000-000000000002', { generatedAt: '2026-06-11T10:00:00.000Z' });
    expect(r).toBeNull();
  });
});
