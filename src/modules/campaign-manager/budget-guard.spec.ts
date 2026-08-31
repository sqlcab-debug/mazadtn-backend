import { validateBudget, DEFAULT_BUDGET_CAPS } from './budget-guard';
const base = { currency: 'TND', totalBudgetTnd: 500, dailyBudgetTnd: 50, startAt: '2099-01-01', endAt: '2099-01-06' };
describe('budget guard (TND, déterministe)', () => {
  it('budget valide', () => { const r = validateBudget(base); expect(r.valid).toBe(true); expect(r.totalMillimes).toBe(500000); });
  it('0 TND → invalide', () => { expect(validateBudget({ ...base, totalBudgetTnd: 0 }).valid).toBe(false); });
  it('négatif → invalide', () => { expect(validateBudget({ ...base, totalBudgetTnd: -5 }).valid).toBe(false); });
  it('daily > total → invalide', () => { expect(validateBudget({ ...base, dailyBudgetTnd: 999 }).valid).toBe(false); });
  it('devise non TND → invalide', () => { expect(validateBudget({ ...base, currency: 'EUR' }).valid).toBe(false); });
  it('hard cap total → invalide', () => { expect(validateBudget({ ...base, totalBudgetTnd: 999999999, dailyBudgetTnd: 1 }).valid).toBe(false); });
  it('durée cap → invalide', () => { expect(validateBudget({ ...base, endAt: '2100-01-01' }).valid).toBe(false); });
  it('dépense estimée > total → invalide', () => { expect(validateBudget({ currency:'TND', totalBudgetTnd:100, dailyBudgetTnd:50, startAt:'2099-01-01', endAt:'2099-01-10' }).valid).toBe(false); });
  it('seuil approbation renforcée', () => { expect(validateBudget({ ...base, totalBudgetTnd: 5000, dailyBudgetTnd: 100 }).requiresReinforcedApproval).toBe(true); });
  it('précision décimale (millimes)', () => { expect(validateBudget({ ...base, totalBudgetTnd: 12.345 }).totalMillimes).toBe(12345); });
});
