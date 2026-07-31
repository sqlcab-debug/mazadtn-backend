import { BillingService } from './billing.service';

/**
 * Tests unitaires — cas #6 (idempotence : pas de double facturation).
 * Instanciation directe avec mocks (pas de DI container ni DB).
 */
describe('BillingService', () => {
  let ds: any;
  let feeResolver: any;
  let wallet: any;
  let config: any;
  let svc: BillingService;

  beforeEach(() => {
    ds = { query: jest.fn(), transaction: jest.fn() };
    feeResolver = { resolveRule: jest.fn(), computeAmounts: jest.fn() };
    wallet = { recordTransaction: jest.fn().mockResolvedValue(true) };
    config = { defaultVatPercent: 19 };
    svc = new BillingService(ds, feeResolver, wallet, config);
  });

  it('buildIdempotencyKey est déterministe (sale|lot|type|bailiff)', () => {
    const k = svc.buildIdempotencyKey({
      saleId: 's1', lotId: null, invoiceType: 'LEGAL_VALIDATION', bailiffId: 'b1',
    });
    expect(k).toBe('s1|-|LEGAL_VALIDATION|b1');
  });

  it('clé distincte par lot pour LOT_CERTIFICATION', () => {
    const k1 = svc.buildIdempotencyKey({ saleId: 's1', lotId: 'l1', invoiceType: 'LOT_CERTIFICATION', bailiffId: 'b1' });
    const k2 = svc.buildIdempotencyKey({ saleId: 's1', lotId: 'l2', invoiceType: 'LOT_CERTIFICATION', bailiffId: 'b1' });
    expect(k1).not.toBe(k2);
  });

  it('IDEMPOTENCE: retourne la facture existante et N\'INSÈRE PAS', async () => {
    ds.query.mockResolvedValueOnce([
      { id: 'inv-existing', invoice_number: 'BAILIFF-2026-000000001' },
    ]); // findByIdempotencyKey → existe déjà

    const res = await svc.createInvoiceForEvent({
      invoiceType: 'LEGAL_VALIDATION', saleId: 's1', bailiffId: 'b1',
    });

    expect(res.id).toBe('inv-existing');
    expect(ds.query).toHaveBeenCalledTimes(1); // uniquement le SELECT, aucun INSERT
    expect(feeResolver.resolveRule).not.toHaveBeenCalled();
    expect(wallet.recordTransaction).not.toHaveBeenCalled();
  });

  it('crée une nouvelle facture quand aucune n\'existe (+ crédit wallet)', async () => {
    ds.query
      .mockResolvedValueOnce([]) // findByIdempotencyKey → aucune
      .mockResolvedValueOnce([{ n: '1' }]) // nextval séquence
      .mockResolvedValueOnce([{ id: 'inv-new', invoice_number: 'BAILIFF-2026-000000001' }]); // INSERT RETURNING

    feeResolver.resolveRule.mockResolvedValue(null);
    feeResolver.computeAmounts.mockReturnValue({
      feeRuleId: null, pricingMode: 'FIXED', feePercent: 0,
      subtotal: 50, taxRate: 19, taxAmount: 9.5, total: 59.5,
      mazadtnCommission: 0, bailiffNet: 59.5,
    });

    const res = await svc.createInvoiceForEvent({
      invoiceType: 'LEGAL_VALIDATION', saleId: 's1', bailiffId: 'b1',
    });

    expect(res.id).toBe('inv-new');
    expect(wallet.recordTransaction).toHaveBeenCalledTimes(1);
    const insertSql = ds.query.mock.calls[2][0];
    expect(insertSql).toContain('INSERT INTO mazadtn.bailiff_invoices');
    expect(insertSql).toContain('ON CONFLICT');
  });

  it('génère un numéro BAILIFF-YYYY-NNNNNNNNN', async () => {
    ds.query.mockResolvedValueOnce([{ n: '42' }]);
    const num = await svc.generateInvoiceNumber(new Date('2026-06-04T00:00:00Z'));
    expect(num).toBe('BAILIFF-2026-000000042');
  });

  it('AUDIT (#14): écrit dans la hash-chain et relie audit_log_id + current_hash à la facture', async () => {
    const chain = {
      writeChainedLog: jest.fn().mockResolvedValue({ id: 'log-1', currentHash: 'hash-abc' }),
    };
    const svcWithChain = new BillingService(ds, feeResolver, wallet, config, chain as any);
    ds.query
      .mockResolvedValueOnce([]) // findByIdempotencyKey
      .mockResolvedValueOnce([{ n: '1' }]) // nextval
      .mockResolvedValueOnce([{ id: 'inv-new', invoice_number: 'BAILIFF-2026-000000001' }]) // INSERT
      .mockResolvedValueOnce([]); // UPDATE audit_log_id/current_hash

    feeResolver.resolveRule.mockResolvedValue(null);
    feeResolver.computeAmounts.mockReturnValue({
      feeRuleId: null, pricingMode: 'FIXED', feePercent: 0,
      subtotal: 50, taxRate: 19, taxAmount: 9.5, total: 59.5,
      mazadtnCommission: 0, bailiffNet: 59.5,
    });

    const res = await svcWithChain.createInvoiceForEvent({
      invoiceType: 'LEGAL_VALIDATION', saleId: 's1', bailiffId: 'b1',
      actorId: 'b1', actorRole: 'bailiff',
    });

    expect(chain.writeChainedLog).toHaveBeenCalledTimes(1);
    const logArg = chain.writeChainedLog.mock.calls[0][0];
    expect(logArg.action).toBe('BAILIFF_INVOICE_ISSUED');
    expect(logArg.entityType).toBe('bailiff_invoice');
    expect(logArg.entityId).toBe('inv-new');
    expect(logArg.actorId).toBe('b1');
    // la facture porte le lien de preuve
    expect(res.audit_log_id).toBe('log-1');
    expect(res.current_hash).toBe('hash-abc');
    // un UPDATE a bien été émis pour relier l'audit
    const updateSql = ds.query.mock.calls[3][0];
    expect(updateSql).toContain('UPDATE mazadtn.bailiff_invoices');
    expect(updateSql).toContain('audit_log_id');
  });

  it('sans service d\'audit (chain absent), la facture est créée sans planter', async () => {
    ds.query
      .mockResolvedValueOnce([]) // findByIdempotencyKey
      .mockResolvedValueOnce([{ n: '1' }]) // nextval
      .mockResolvedValueOnce([{ id: 'inv-new', invoice_number: 'BAILIFF-2026-000000001' }]); // INSERT
    feeResolver.resolveRule.mockResolvedValue(null);
    feeResolver.computeAmounts.mockReturnValue({
      feeRuleId: null, pricingMode: 'FIXED', feePercent: 0,
      subtotal: 50, taxRate: 19, taxAmount: 9.5, total: 59.5,
      mazadtnCommission: 0, bailiffNet: 59.5,
    });
    // svc (sans chain) — ne doit appeler aucune query d'UPDATE audit
    const res = await svc.createInvoiceForEvent({ invoiceType: 'LEGAL_VALIDATION', saleId: 's1', bailiffId: 'b1' });
    expect(res.id).toBe('inv-new');
    expect(ds.query).toHaveBeenCalledTimes(3); // select + nextval + insert (pas d'UPDATE audit)
  });
});
