import * as crypto from 'node:crypto';
import { SellerSettlementService } from '../../src/modules/seller-settlement/seller-settlement.service';
import {
  renderSellerSettlementHtml,
} from '../../src/modules/seller-settlement/seller-settlement-template';

/**
 * F0.3 — Tests unitaires : l'état de règlement vendeur est une COPIE fidèle des
 * settlements (aucun recalcul). Totaux sommés ; hash stable ; signature Ed25519.
 */
function stl(lotId: string, over: any = {}): any {
  return {
    id: `set-${lotId}`,
    saleId: 'sale-1',
    lotId,
    saleType: 'BAILIFF_CREATED',
    adjudicationPrice: 100000,
    platformCommissionTtc: 5000,
    bailiffCommissionTtc: 10000,
    sellerNetAmount: 85000,
    vatRate: 19,
    currency: 'TND',
    status: 'LOCKED',
    ...over,
  };
}
const GEN = '2026-06-11T10:00:00.000Z';
const opts = (totalLots?: number) => ({
  sellerId: 'seller-1',
  totalLots: totalLots ?? null,
  generatedAt: GEN,
});

describe('F0.3 — buildStatement (copie, aucun recalcul)', () => {
  it('CAS 1 — 100000 / 5000 / 10000 / 85000', () => {
    const s = SellerSettlementService.buildStatement([stl('lot-1')], opts(1));
    expect(s.lots).toHaveLength(1);
    expect(s.lots[0].adjudicationPrice).toBe(100000);
    expect(s.lots[0].platformCommissionTtc).toBe(5000);
    expect(s.lots[0].bailiffCommissionTtc).toBe(10000);
    expect(s.lots[0].sellerNetAmount).toBe(85000);
    expect(s.totals.adjudication).toBe(100000);
    expect(s.totals.platformCommissionTtc).toBe(5000);
    expect(s.totals.bailiffCommissionTtc).toBe(10000);
    expect(s.totals.sellerNetAmount).toBe(85000);
    expect(s.soldCount).toBe(1);
    expect(s.unsoldCount).toBe(0);
  });

  it('CAS 2 — huissier forfaitaire (500 TTC → net 94500)', () => {
    const s = SellerSettlementService.buildStatement(
      [stl('lot-1', { bailiffCommissionTtc: 500, sellerNetAmount: 94500 })],
      opts(1),
    );
    expect(s.totals.bailiffCommissionTtc).toBe(500);
    expect(s.totals.sellerNetAmount).toBe(94500);
  });

  it('CAS 3 — huissier = 0 (net 95000)', () => {
    const s = SellerSettlementService.buildStatement(
      [stl('lot-1', { bailiffCommissionTtc: 0, sellerNetAmount: 95000 })],
      opts(1),
    );
    expect(s.totals.bailiffCommissionTtc).toBe(0);
    expect(s.totals.sellerNetAmount).toBe(95000);
  });

  it('CAS 4 — plusieurs lots (totaux sommés, invendus calculés)', () => {
    const s = SellerSettlementService.buildStatement(
      [
        stl('lot-1'),
        stl('lot-2', {
          adjudicationPrice: 50000,
          platformCommissionTtc: 2500,
          bailiffCommissionTtc: 0,
          sellerNetAmount: 47500,
        }),
      ],
      opts(3), // 3 lots au total → 1 invendu
    );
    expect(s.lots).toHaveLength(2);
    expect(s.totals.adjudication).toBe(150000);
    expect(s.totals.platformCommissionTtc).toBe(7500);
    expect(s.totals.bailiffCommissionTtc).toBe(10000);
    expect(s.totals.sellerNetAmount).toBe(132500);
    expect(s.soldCount).toBe(2);
    expect(s.unsoldCount).toBe(1);
  });
});

describe('F0.3 — hash (CAS 5)', () => {
  it('document_hash stable et déterministe pour un même statement', () => {
    const s1 = SellerSettlementService.buildStatement([stl('lot-1')], opts(1));
    const s2 = SellerSettlementService.buildStatement([stl('lot-1')], opts(1));
    const h1 = SellerSettlementService.computeDocumentHash(s1);
    const h2 = SellerSettlementService.computeDocumentHash(s2);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('settlement_hash stable (provenance) et indépendant de generated_at', () => {
    const a = SellerSettlementService.computeSettlementHash([stl('lot-1'), stl('lot-2')]);
    const b = SellerSettlementService.computeSettlementHash([stl('lot-2'), stl('lot-1')]);
    expect(a).toBe(b); // tri par lotId → ordre indifférent
  });

  it('document_hash change si un total change', () => {
    const base = SellerSettlementService.computeDocumentHash(
      SellerSettlementService.buildStatement([stl('lot-1')], opts(1)),
    );
    const diff = SellerSettlementService.computeDocumentHash(
      SellerSettlementService.buildStatement(
        [stl('lot-1', { sellerNetAmount: 84999 })],
        opts(1),
      ),
    );
    expect(diff).not.toBe(base);
  });
});

describe('F0.3 — signature Ed25519 (CAS 6)', () => {
  it('sign/verify valide ; falsification du document_hash → invalide', () => {
    const s = SellerSettlementService.buildStatement([stl('lot-1')], opts(1));
    const docHash = SellerSettlementService.computeDocumentHash(s);
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const payload = JSON.stringify({ resourceType: 'seller_settlement', documentHash: docHash });
    const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey);
    expect(crypto.verify(null, Buffer.from(payload, 'utf8'), publicKey, sig)).toBe(true);
    const tampered = JSON.stringify({ resourceType: 'seller_settlement', documentHash: '0'.repeat(64) });
    expect(crypto.verify(null, Buffer.from(tampered, 'utf8'), publicKey, sig)).toBe(false);
  });
});

describe('F0.3 — rendu FR / AR / bilingue', () => {
  const s = SellerSettlementService.buildStatement([stl('lot-1')], opts(1));
  const h = SellerSettlementService.computeDocumentHash(s);

  it('FR contient titre + montants + mentions', () => {
    const html = renderSellerSettlementHtml(s, h, 'fr');
    expect(html).toContain('ÉTAT DE RÈGLEMENT VENDEUR');
    expect(html).toContain('85'); // net vendeur formaté
    expect(html).toContain('La TVA est incluse dans les commissions.');
    expect(html).toContain(h);
  });

  it('AR contient titre + mention TVA arabe', () => {
    const html = renderSellerSettlementHtml(s, h, 'ar');
    expect(html).toContain('كشف تسوية البائع');
    expect(html).toContain('العمولات تتضمن الأداء على القيمة المضافة');
  });

  it('bilingue contient FR + AR (mêmes chiffres, même hash)', () => {
    const html = renderSellerSettlementHtml(s, h, 'bilingual');
    expect(html).toContain('ÉTAT DE RÈGLEMENT VENDEUR');
    expect(html).toContain('كشف تسوية البائع');
    // un seul hash documentaire, présent pour les deux langues
    expect(html.split(h).length - 1).toBeGreaterThanOrEqual(2);
  });
});
