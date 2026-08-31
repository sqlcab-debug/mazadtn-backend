import { validateCampaign } from './campaign-validator';
const ok = { hasSale: true, lotIds: ['l1'], approvedCreativeCount: 1, rejectedOrInvalidCreativeCount: 0, budgetValid: true, scheduleHasFutureStep: true, endInPast: false, destinationValid: true, utmValid: true, externalExecutionRequested: false, externalExecutionEnabled: false, lowReadinessLots: 0 };
describe('campaign validator', () => {
  it('PASS', () => { expect(validateCampaign(ok).verdict).toBe('PASS'); });
  it('BLOCK sans créatif', () => { expect(validateCampaign({ ...ok, approvedCreativeCount: 0 }).verdict).toBe('BLOCK'); });
  it('BLOCK créatif rejeté', () => { expect(validateCampaign({ ...ok, rejectedOrInvalidCreativeCount: 1 }).verdict).toBe('BLOCK'); });
  it('BLOCK budget invalide', () => { expect(validateCampaign({ ...ok, budgetValid: false }).verdict).toBe('BLOCK'); });
  it('BLOCK fin dans le passé', () => { expect(validateCampaign({ ...ok, endInPast: true }).verdict).toBe('BLOCK'); });
  it('BLOCK exécution externe demandée alors que OFF', () => { expect(validateCampaign({ ...ok, externalExecutionRequested: true, externalExecutionEnabled: false }).verdict).toBe('BLOCK'); });
  it('WARN readiness faible', () => { const r = validateCampaign({ ...ok, lowReadinessLots: 2 }); expect(r.verdict).toBe('WARN'); });
});
