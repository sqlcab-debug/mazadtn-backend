/**
 * FACTURE ACHETEUR GROUPÉE (modèle courtier) — regroupe tous les lots d'un acheteur
 * sur une facture unique. Règles fiscales : commission acheteur = 0, TVA = 0 (la TVA
 * ne porte que sur la commission, nulle pour l'acheteur), net = Σ prix adjugés.
 * La validation admin « 1 clic » passe tous les lots à payé + pose UN numéro groupé.
 */
import { buildBuyerInvoiceHtml, type BuyerInvoiceGroup } from '../../common/buyer-avis.template';
import { PaymentsService } from './payments.service';

describe('buildBuyerInvoiceHtml — totaux & TVA', () => {
  const base: BuyerInvoiceGroup = {
    invoiceNumber: 'AP-2026-00042',
    buyerName: 'Ali Ben Salah',
    buyerEmail: 'ali@example.com',
    isPaid: false,
    issuedAt: '2026-08-06T10:00:00Z',
    paidAt: null,
    deadline: '2026-08-11T10:00:00Z',
    lots: [
      { lotNumber: '12-3', lotTitle: 'PC portable Dell', adjudicationPrice: 550 },
      { lotNumber: '12-4', lotTitle: 'Écran 27"', adjudicationPrice: 200.5 },
      { lotNumber: '12-5', lotTitle: 'Imprimante', adjudicationPrice: 149.5 },
    ],
  };

  it('additionne les lots, commission=0, TVA=0, net = Σ prix', () => {
    const html = buildBuyerInvoiceHtml(base);
    // 3 lots présents
    expect(html).toContain('PC portable Dell');
    expect(html).toContain('Écran 27"');
    expect(html).toContain('Imprimante');
    // Total = 550 + 200,500 + 149,500 = 900,000
    expect(html).toContain('900,000');
    // TVA mentionnée et nulle
    expect(html).toMatch(/TVA 19 %/);
    // Titre proforma
    expect(html).toContain('FACTURE PROFORMA');
    expect(html).not.toContain('ACQUITTÉE');
  });

  it('acheteur professionnel : facture au nom de la SOCIÉTÉ (raison sociale + MF + contact)', () => {
    const html = buildBuyerInvoiceHtml({
      ...base,
      buyerName: 'asma hamidi',
      buyerEmail: 'asma.hamidi@2cm-industries.com',
      buyerCompany: { name: '2CM INDUSTRIES', taxId: '1486620/C', address: 'TYNA SFAX TUNISIE' },
    });
    expect(html).toContain('2CM INDUSTRIES');
    expect(html).toContain('Matricule Fiscal : 1486620/C');
    expect(html).toContain('TYNA SFAX TUNISIE');
    // La personne physique devient un simple contact
    expect(html).toContain('Contact : asma hamidi');
  });

  it('acheteur particulier (sans société) : nom personnel, pas de bloc société', () => {
    const html = buildBuyerInvoiceHtml({ ...base, buyerName: 'Ali Ben Salah', buyerEmail: 'ali@x.tn' });
    expect(html).toContain('Ali Ben Salah');
    expect(html).not.toContain('Matricule Fiscal :');
    expect(html).not.toContain('Contact :');
  });

  it('variante acquittée : titre + codes de retrait', () => {
    const paid: BuyerInvoiceGroup = {
      ...base,
      isPaid: true,
      paidAt: '2026-08-07T09:00:00Z',
      lots: base.lots.map((l, i) => ({ ...l, pickupCode: `CODE${i}` })),
    };
    const html = buildBuyerInvoiceHtml(paid);
    expect(html).toContain('ACQUITTÉE');
    expect(html).toContain('Codes de retrait');
    expect(html).toContain('CODE0');
  });
});

function makeSvc(overrides: any = {}) {
  const paymentsRepo: any = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(async (p: any) => p),
    ...overrides.paymentsRepo,
  };
  const emailService: any = { send: jest.fn().mockResolvedValue({ success: true }) };
  const eventEmitter: any = { emit: jest.fn() };
  const dataSource: any = overrides.dataSource;
  const svc = new PaymentsService(
    paymentsRepo,
    {} as any,
    {} as any,
    emailService,
    dataSource,
    undefined,
    undefined,
    eventEmitter,
    undefined,
  );
  return { svc, paymentsRepo, emailService };
}

describe('PaymentsService.getBuyerInvoiceGroup — groupage', () => {
  it('regroupe les lots NON réglés en proforma (PRO-…) avec bon total', async () => {
    const rows = [
      { id: 'p1', winnerUserId: 'u1', winnerName: 'Ali', winnerEmail: 'ali@x.tn', lotNumber: '1', lotTitle: 'A', adjudicationPrice: 100, status: 'pending', createdAt: new Date('2026-08-01') },
      { id: 'p2', winnerUserId: 'u1', winnerName: 'Ali', winnerEmail: 'ali@x.tn', lotNumber: '2', lotTitle: 'B', adjudicationPrice: 250, status: 'overdue', createdAt: new Date('2026-08-02') },
      { id: 'p3', winnerUserId: 'u1', winnerName: 'Ali', winnerEmail: 'ali@x.tn', lotNumber: '3', lotTitle: 'C', adjudicationPrice: 999, status: 'paid', createdAt: new Date('2026-07-01') },
    ];
    const { svc } = makeSvc({ paymentsRepo: { find: jest.fn().mockResolvedValue(rows) } });
    const data = await svc.getBuyerInvoiceGroup('u1');
    expect(data).not.toBeNull();
    expect(data!.group.isPaid).toBe(false);
    expect(data!.group.lots).toHaveLength(2); // seulement pending+overdue
    expect(data!.group.invoiceNumber).toMatch(/^PRO-/);
    const total = data!.group.lots.reduce((s, l) => s + l.adjudicationPrice, 0);
    expect(total).toBe(350);
  });

  it('tous réglés → facture acquittée avec le numéro groupé posé', async () => {
    const rows = [
      { id: 'p1', winnerUserId: 'u1', winnerName: 'Ali', winnerEmail: 'ali@x.tn', lotNumber: '1', lotTitle: 'A', adjudicationPrice: 100, status: 'paid', buyerInvoiceNumber: 'AP-2026-00009', paidAt: new Date('2026-08-05'), createdAt: new Date('2026-08-01') },
    ];
    const { svc } = makeSvc({ paymentsRepo: { find: jest.fn().mockResolvedValue(rows) } });
    const data = await svc.getBuyerInvoiceGroup('u1');
    expect(data!.group.isPaid).toBe(true);
    expect(data!.group.invoiceNumber).toBe('AP-2026-00009');
  });
});

describe('PaymentsService.payBuyerInvoice — validation 1 clic', () => {
  it('marque tous les lots non réglés payés + pose un numéro AP groupé', async () => {
    const OLD = process.env.INVOICE_AVIS_NUMBERING_ENABLED;
    delete process.env.INVOICE_AVIS_NUMBERING_ENABLED; // fallback déterministe AP-<year>-<hex>
    const scope = [
      { id: 'p1', winnerUserId: 'u1', status: 'pending', adjudicationPrice: 100, lotId: 'l1', totalAmount: 100, pickupCode: null },
      { id: 'p2', winnerUserId: 'u1', status: 'overdue', adjudicationPrice: 250, lotId: 'l2', totalAmount: 250, pickupCode: null },
    ];
    const managerRepo = {
      find: jest.fn().mockResolvedValue(scope),
      save: jest.fn(async (x: any) => x),
    };
    const dataSource = {
      transaction: jest.fn(async (cb: any) => cb({ getRepository: () => managerRepo })),
    };
    // getBuyerInvoiceGroup (appelé par l'e-mail acquitté) → [] → pas d'e-mail/PDF
    const { svc } = makeSvc({ paymentsRepo: { find: jest.fn().mockResolvedValue([]) }, dataSource });

    const res = await svc.payBuyerInvoice('u1', { paymentMethod: 'virement' });
    expect(res.count).toBe(2);
    expect(res.total).toBe(350);
    expect(res.invoiceNumber).toMatch(/^AP-\d{4}-/);
    expect(scope.every((p) => p.status === 'paid')).toBe(true);
    expect(scope.every((p: any) => p.buyerInvoiceNumber === res.invoiceNumber)).toBe(true);

    if (OLD === undefined) delete process.env.INVOICE_AVIS_NUMBERING_ENABLED;
    else process.env.INVOICE_AVIS_NUMBERING_ENABLED = OLD;
  });
});
