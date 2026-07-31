import * as crypto from 'node:crypto';
import {
  SettlementPvService,
  PV_FINANCIAL_VAT_NOTE,
} from '../../src/modules/legal-documents/services/settlement-pv.service';

/**
 * F0.2 — Tests unitaires : le PV est une copie fidèle du Financial Settlement.
 * Couvre buildFinancialBlock (identité des montants) + computePvHash (stabilité)
 * + signature Ed25519 sur un payload incluant le pv_hash.
 */
function settlement(partial: any = {}): any {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    saleId: 'sale-1',
    lotId: 'lot-1',
    saleType: 'BAILIFF_CREATED',
    adjudicationPrice: 100000,
    buyerPaidAmount: 100000,
    platformCommissionPercent: 5,
    platformCommissionTtc: 5000,
    platformCommissionHt: 4201.681,
    platformCommissionVat: 798.319,
    bailiffCommissionType: 'PERCENT_TTC',
    bailiffCommissionTtc: 10000,
    bailiffCommissionHt: 8403.361,
    bailiffCommissionVat: 1596.639,
    sellerNetAmount: 85000,
    vatRate: 19,
    currency: 'TND',
    status: 'LOCKED',
    lockedAt: new Date('2026-06-11T10:00:00.000Z'),
    createdBy: 'sys',
    createdAt: new Date('2026-06-11T10:00:00.000Z'),
    ...partial,
  };
}

describe('F0.2 — SettlementPvService.buildFinancialBlock', () => {
  it('CAS 1 — PV reflète exactement le settlement (100000 / 5000 / 10000 / 85000)', () => {
    const b = SettlementPvService.buildFinancialBlock(settlement());
    expect(b.adjudicationPrice).toBe(100000);
    expect(b.platformCommissionTtc).toBe(5000);
    expect(b.bailiffCommissionTtc).toBe(10000);
    expect(b.sellerNetAmount).toBe(85000);
    expect(b.currency).toBe('TND');
    expect(b.vatNote).toBe(PV_FINANCIAL_VAT_NOTE);
    expect(b.settlementStatus).toBe('LOCKED');
    expect(b.settlementId).toBe('11111111-1111-1111-1111-111111111111');
    expect(b.settlementDate).toBe('2026-06-11T10:00:00.000Z');
  });

  it('CAS 2 — commission huissier forfaitaire (FIXED_TTC 500)', () => {
    const b = SettlementPvService.buildFinancialBlock(
      settlement({
        bailiffCommissionType: 'FIXED_TTC',
        bailiffCommissionTtc: 500,
        sellerNetAmount: 94500,
      }),
    );
    expect(b.bailiffCommissionTtc).toBe(500);
    expect(b.sellerNetAmount).toBe(94500);
  });

  it('CAS 3 — commission huissier 0 (NONE)', () => {
    const b = SettlementPvService.buildFinancialBlock(
      settlement({
        bailiffCommissionType: 'NONE',
        bailiffCommissionTtc: 0,
        sellerNetAmount: 95000,
      }),
    );
    expect(b.bailiffCommissionTtc).toBe(0);
    expect(b.sellerNetAmount).toBe(95000);
  });

  it('CAS 4 — bloc unique partagé FR / AR (mêmes données financières, langue-agnostique)', () => {
    const b = SettlementPvService.buildFinancialBlock(settlement());
    // Le même bloc alimente les deux pages (FR + AR) → identité garantie.
    expect(b.adjudicationPrice).toBe(100000);
    expect(b.sellerNetAmount).toBe(85000);
    // valeurs numériques uniques (pas de variante par langue)
    const json = JSON.stringify(b);
    expect(json).toContain('"adjudicationPrice":100000');
    expect(json).toContain('"sellerNetAmount":85000');
  });
});

describe('F0.2 — SettlementPvService.computePvHash', () => {
  it('CAS 5 — hash stable et déterministe pour un même settlement', () => {
    const b1 = SettlementPvService.buildFinancialBlock(settlement());
    const b2 = SettlementPvService.buildFinancialBlock(settlement());
    const h1 = SettlementPvService.computePvHash(b1);
    const h2 = SettlementPvService.computePvHash(b2);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hash change si un montant change (intégrité)', () => {
    const base = SettlementPvService.computePvHash(
      SettlementPvService.buildFinancialBlock(settlement()),
    );
    const tampered = SettlementPvService.computePvHash(
      SettlementPvService.buildFinancialBlock(
        settlement({ sellerNetAmount: 84999 }),
      ),
    );
    expect(tampered).not.toBe(base);
  });
});

describe('F0.2 — CAS 6 : signature Ed25519 sur payload incluant le pv_hash', () => {
  it('sign/verify valide ; détection de falsification', () => {
    const block = SettlementPvService.buildFinancialBlock(settlement());
    const pvHash = SettlementPvService.computePvHash(block);

    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const payload = JSON.stringify({
      documentNumber: 'PV-MZT-2026-000000001',
      currentHash: 'abc',
      pvHash,
    });
    const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey);
    expect(crypto.verify(null, Buffer.from(payload, 'utf8'), publicKey, sig)).toBe(true);

    // Falsification du pv_hash → signature invalide (hash différent garanti)
    const tamperedHash = '0'.repeat(64);
    expect(tamperedHash).not.toBe(pvHash);
    const tampered = JSON.stringify({
      documentNumber: 'PV-MZT-2026-000000001',
      currentHash: 'abc',
      pvHash: tamperedHash,
    });
    expect(crypto.verify(null, Buffer.from(tampered, 'utf8'), publicKey, sig)).toBe(false);
  });
});
