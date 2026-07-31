import { BillingPdfService } from './billing-pdf.service';
import { INVOICE_TEMPLATE_HTML } from '../templates/invoice-template';

/**
 * Tests unitaires — cas #15 (PDF facture bilingue généré + historisé).
 * Le rendu PDF (Chromium) et S3 sont mockés : on valide le pipeline (render →
 * sha256 → UPDATE pdf_s3_key/pdf_sha256) sans dépendances externes.
 */
describe('BillingPdfService', () => {
  let ds: any;
  let config: any;
  let svc: BillingPdfService;

  const invoiceRow = {
    id: 'inv-1',
    invoice_number: 'BAILIFF-2026-000000001',
    invoice_type: 'LEGAL_VALIDATION',
    status: 'ISSUED',
    sale_id: null,
    lot_id: null,
    bailiff_id: 'b1',
    subtotal_amount: '50.000',
    tax_rate: '19.00',
    tax_amount: '9.500',
    total_amount: '59.500',
    mazadtn_commission_amount: '0.000',
    bailiff_net_amount: '59.500',
    currency: 'TND',
    current_hash: 'abc123',
    issued_at: '2026-06-04T00:00:00.000Z',
    metadata: null,
  };

  beforeEach(() => {
    ds = { query: jest.fn() };
    config = { pdfEngine: 'puppeteer', s3Bucket: 'test-bucket', enabled: true, signedUrlTtlSeconds: 900 };
    svc = new BillingPdfService(ds, config);
  });

  it('renderHtml remplit les placeholders bilingues (FR + AR)', async () => {
    ds.query.mockResolvedValueOnce([]); // SELECT users (best-effort)
    const html = await svc.renderHtml(invoiceRow);
    expect(html).toContain('BAILIFF-2026-000000001');
    expect(html).toContain('Validation juridique'); // FR
    expect(html).toContain('مصادقة قانونية'); // AR
    expect(html).toContain('59.500');
    expect(html).not.toContain('{{INVOICE_NUMBER}}'); // tous les placeholders remplacés
    expect(html).not.toContain('{{TOTAL}}');
  });

  it('le template embarqué contient les 2 langues', () => {
    expect(INVOICE_TEMPLATE_HTML).toContain("Facture d'honoraires d'huissier");
    expect(INVOICE_TEMPLATE_HTML).toContain('فاتورة أتعاب العدل المنفذ');
  });

  it('#15: generateAndStore calcule sha256 et met à jour pdf_s3_key + pdf_sha256', async () => {
    ds.query
      .mockResolvedValueOnce([invoiceRow]) // SELECT * invoice
      .mockResolvedValueOnce([]) // SELECT users (renderHtml)
      .mockResolvedValueOnce([]); // UPDATE pdf_s3_key/pdf_sha256

    jest.spyOn(svc, 'generatePdfBuffer').mockResolvedValue({ buffer: Buffer.from('PDFDATA'), engine: 'mock' });
    jest.spyOn(svc as any, 'archiveToS3').mockResolvedValue('bailiff-invoices/2026/06/04/BAILIFF-2026-000000001.pdf');

    const res = await svc.generateAndStore('inv-1');

    expect(res).not.toBeNull();
    expect(res!.sha256).toHaveLength(64); // SHA-256 hex
    expect(res!.s3Key).toContain('BAILIFF-2026-000000001.pdf');

    const updateCall = ds.query.mock.calls[2];
    expect(updateCall[0]).toContain('UPDATE mazadtn.bailiff_invoices');
    expect(updateCall[0]).toContain('pdf_sha256');
    expect(updateCall[1][2]).toBe(res!.sha256); // pdf_sha256 = hash calculé
    expect(updateCall[1][1]).toContain('.pdf'); // pdf_s3_key
  });

  it('generateAndStore retourne null si facture introuvable', async () => {
    ds.query.mockResolvedValueOnce([]); // SELECT * → aucune
    const res = await svc.generateAndStore('missing');
    expect(res).toBeNull();
  });

  it('fire-and-forget no-op si flag désactivé', () => {
    config.enabled = false;
    const spy = jest.spyOn(svc, 'generateAndStore');
    svc.generateAndStoreFireAndForget('inv-1');
    expect(spy).not.toHaveBeenCalled();
  });
});
