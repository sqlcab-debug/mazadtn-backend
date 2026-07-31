import { buildInvoiceNumber } from './payments.service';

/**
 * F0.8J — Régression « duplicate invoice_number ».
 * Garantit l'unicité globale (inter-ventes) et le déterminisme par lot.
 */
describe('F0.8J — buildInvoiceNumber', () => {
  const LOT_A = { id: '1525c094-aedf-404e-80fd-3e16129cdbed', lotNumber: 1 };
  const LOT_B = { id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', lotNumber: 1 };

  it('produit des numéros DIFFÉRENTS pour deux lots n°1 de ventes différentes (cœur du bug)', () => {
    expect(buildInvoiceNumber(LOT_A)).not.toEqual(buildInvoiceNumber(LOT_B));
  });

  it('est déterministe pour un même lot (idempotence du paiement)', () => {
    expect(buildInvoiceNumber(LOT_A)).toEqual(buildInvoiceNumber(LOT_A));
  });

  it('intègre l’UUID complet du lot (garantie d’unicité)', () => {
    expect(buildInvoiceNumber(LOT_A)).toContain('1525C094AEDF404E80FD3E16129CDBED');
  });

  it('accepte lot_number (snake_case) et préfixe lisible', () => {
    const inv = buildInvoiceNumber({ id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', lot_number: 3 });
    expect(inv.startsWith('INV-')).toBe(true);
    expect(inv).toContain('-3-');
  });

  it('reste unique sur 1000 lots (aucune collision)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      // uuid déterministe simple pour le test
      const id = `${i.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
      seen.add(buildInvoiceNumber({ id, lotNumber: (i % 5) + 1 }));
    }
    expect(seen.size).toBe(1000);
  });
});
