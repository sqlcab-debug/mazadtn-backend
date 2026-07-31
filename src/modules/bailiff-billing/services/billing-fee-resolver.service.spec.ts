import { BillingFeeResolverService, DEFAULT_FEE } from './billing-fee-resolver.service';
import { BailiffFeePricingMode, BailiffInvoiceType } from '../enums/billing.enums';

/**
 * Tests unitaires — cas #12 (barème) + calculs de montants.
 * Instanciation directe avec mocks (pas de DI container ni DB).
 */
describe('BillingFeeResolverService', () => {
  let repo: any;
  let config: any;
  let svc: BillingFeeResolverService;

  beforeEach(() => {
    repo = { find: jest.fn() };
    config = { defaultVatPercent: 19, mazadtnCommissionPercent: 0 };
    svc = new BillingFeeResolverService(repo, config);
  });

  describe('computeAmounts', () => {
    it('FIXED: subtotal = fixe, TVA appliquée', () => {
      const rule: any = { id: 'r1', pricingMode: BailiffFeePricingMode.FIXED, fixedAmount: '50', taxRate: '19' };
      const a = svc.computeAmounts(BailiffInvoiceType.LEGAL_VALIDATION, rule, {});
      expect(a.subtotal).toBe(50);
      expect(a.taxAmount).toBe(9.5);
      expect(a.total).toBe(59.5);
      expect(a.feeRuleId).toBe('r1');
    });

    it('PER_LOT: subtotal = fixe × nombre de lots', () => {
      const rule: any = { id: 'r2', pricingMode: BailiffFeePricingMode.PER_LOT, fixedAmount: '10', taxRate: '0' };
      const a = svc.computeAmounts(BailiffInvoiceType.LOT_CERTIFICATION, rule, { lotCount: 3 });
      expect(a.subtotal).toBe(30);
      expect(a.total).toBe(30);
    });

    it('PERCENTAGE: subtotal = base × taux', () => {
      const rule: any = { id: 'r3', pricingMode: BailiffFeePricingMode.PERCENTAGE, percentageRate: '5', taxRate: '0' };
      const a = svc.computeAmounts(BailiffInvoiceType.JUDICIAL_SALE, rule, { baseAmount: 1000 });
      expect(a.subtotal).toBe(50);
    });

    it('bornes min/max respectées', () => {
      const rule: any = { id: 'r4', pricingMode: BailiffFeePricingMode.PERCENTAGE, percentageRate: '5', taxRate: '0', minAmount: '80', maxAmount: '120' };
      expect(svc.computeAmounts('X', rule, { baseAmount: 1000 }).subtotal).toBe(80); // 50 → 80
      expect(svc.computeAmounts('X', rule, { baseAmount: 5000 }).subtotal).toBe(120); // 250 → 120
    });

    it('fallback DEFAULT_FEE quand aucune règle', () => {
      const a = svc.computeAmounts(BailiffInvoiceType.LEGAL_VALIDATION, null, {});
      expect(a.subtotal).toBe(DEFAULT_FEE[BailiffInvoiceType.LEGAL_VALIDATION].fixed);
      expect(a.feeRuleId).toBeNull();
    });

    it('commission MazadTN: net = total − commission', () => {
      config.mazadtnCommissionPercent = 10;
      const rule: any = { id: 'r5', pricingMode: BailiffFeePricingMode.FIXED, fixedAmount: '100', taxRate: '0' };
      const a = svc.computeAmounts('X', rule, {});
      expect(a.subtotal).toBe(100);
      expect(a.mazadtnCommission).toBe(10);
      expect(a.bailiffNet).toBe(90);
    });
  });

  describe('resolveRule — priorité huissier > bureau > global', () => {
    it('règle spécifique huissier prioritaire (pas de lookup global)', async () => {
      const bailiffRule = { id: 'b1', effectiveTo: null };
      repo.find.mockResolvedValueOnce([bailiffRule]);
      const r = await svc.resolveRule('LEGAL_VALIDATION', 'bailiff-1', 'office-1');
      expect(r).toBe(bailiffRule);
      expect(repo.find).toHaveBeenCalledTimes(1);
    });

    it('fallback global quand ni huissier ni bureau', async () => {
      repo.find.mockResolvedValueOnce([]); // huissier
      repo.find.mockResolvedValueOnce([]); // bureau
      const globalRule = { id: 'g1', effectiveTo: null };
      repo.find.mockResolvedValueOnce([globalRule]); // global
      const r = await svc.resolveRule('LEGAL_VALIDATION', 'bailiff-1', 'office-1');
      expect(r).toBe(globalRule);
      expect(repo.find).toHaveBeenCalledTimes(3);
    });

    it('ignore une règle dont effective_to est passée', async () => {
      const past = new Date(Date.now() - 1000);
      repo.find.mockResolvedValueOnce([{ id: 'expired', effectiveTo: past }]); // huissier expiré
      repo.find.mockResolvedValueOnce([]); // bureau
      repo.find.mockResolvedValueOnce([]); // global
      const r = await svc.resolveRule('X', 'b', 'o');
      expect(r).toBeNull();
    });
  });
});
