import { DryRunCampaignAdapter } from './dry-run.adapter';
import { MetaCampaignAdapter } from './meta.adapter';
const validPayload = () => ({
  platform: 'DRY_RUN' as const, campaignName: 'C', objective: 'BIDDERS',
  budget: { currency: 'TND', totalTnd: 500, dailyTnd: 50 },
  schedule: [{ runAt: '2099-01-01T00:00:00Z', phase: 'J-1' }],
  creatives: [{ channel: 'facebook', language: 'fr', variant: 'A', fields: { headline: 'x' } }],
  audience: { country: 'TN' },
  destinationUrl: 'https://www.mazadtn.com/lot/abc?utm_campaign=mazadtn_c',
  utm: { utm_campaign: 'mazadtn_c', utm_source: 'facebook' },
});
describe('DryRunCampaignAdapter', () => {
  const a = new DryRunCampaignAdapter();
  it('payload valide → dry-run OK, spend 0', () => {
    const r = a.dryRun(validPayload());
    expect(r.validation.valid).toBe(true);
    expect(r.wouldCreateCampaign).toBe(true);
    expect(r.wouldSpendTnd).toBe(0);
  });
  it('payload invalide (pas de créatif) → FAIL', () => {
    const p = { ...validPayload(), creatives: [] };
    expect(a.dryRun(p).validation.valid).toBe(false);
  });
  it('URL non MazadTN → invalide', () => {
    const p = { ...validPayload(), destinationUrl: 'https://evil.com/x' };
    expect(a.dryRun(p).validation.valid).toBe(false);
  });
  it('publish() BLOQUÉ', async () => {
    await expect(a.publish(validPayload())).rejects.toThrow('EXTERNAL_EXECUTION_DISABLED');
  });
  it('Meta adapter : publish() BLOQUÉ, dry-run OK', async () => {
    const m = new MetaCampaignAdapter();
    expect(m.dryRun(validPayload()).payload.platform).toBe('META');
    await expect(m.publish(validPayload())).rejects.toThrow('EXTERNAL_EXECUTION_DISABLED');
  });
});
