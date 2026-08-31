import { buildUtm, buildDestinationUrl } from './utm-generator';
describe('UTM generator (déterministe, sans PII)', () => {
  it('déterministe + convention', () => {
    const a = buildUtm({ channel: 'facebook', campaignId: 'CID-1', lotId: 'LOT-9', variant: 'A' });
    const b = buildUtm({ channel: 'facebook', campaignId: 'CID-1', lotId: 'LOT-9', variant: 'A' });
    expect(a).toEqual(b);
    expect(a.utm_source).toBe('facebook');
    expect(a.utm_medium).toBe('paid_social');
    expect(a.utm_campaign).toMatch(/^mazadtn_/);
    expect(a.utm_content).toMatch(/^lot_/);
  });
  it('variantes distinctes → content distinct', () => {
    const a = buildUtm({ channel: 'facebook', campaignId: 'c', lotId: 'l', variant: 'A' });
    const b = buildUtm({ channel: 'facebook', campaignId: 'c', lotId: 'l', variant: 'B' });
    expect(a.utm_content).not.toBe(b.utm_content);
  });
  it('pas de caractères invalides (slug)', () => {
    const a = buildUtm({ channel: 'facebook', campaignId: 'A B/@#$', lotId: 'x y' });
    expect(a.utm_campaign).toMatch(/^[a-z0-9_]+$/);
  });
  it('destination MazadTN sûre (pas open-redirect)', () => {
    const utm = buildUtm({ channel: 'facebook', campaignId: 'c', lotId: 'l1' });
    const url = buildDestinationUrl('ignored', 'l1', utm);
    expect(url.startsWith('https://www.mazadtn.com/lot/')).toBe(true);
    expect(url).toContain('utm_campaign=');
  });
});
