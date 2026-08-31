import { classifyChannel, referrerHost } from './channel-classifier';

describe('classifyChannel (déterministe, sans LLM)', () => {
  it('PAID via utm_medium=cpc', () => {
    expect(
      classifyChannel({ utm_source: 'google', utm_medium: 'cpc' }),
    ).toBe('PAID');
  });

  it('PAID via utm_medium=paid_social', () => {
    expect(
      classifyChannel({ utm_source: 'facebook', utm_medium: 'paid_social' }),
    ).toBe('PAID');
  });

  it('PAID via gclid présent (sans utm)', () => {
    expect(classifyChannel({ gclid: 'abc123' })).toBe('PAID');
  });

  it('PAID via fbclid présent', () => {
    expect(classifyChannel({ fbclid: 'IwAR123' })).toBe('PAID');
  });

  it('EMAIL via utm_medium=email', () => {
    expect(
      classifyChannel({ utm_source: 'newsletter', utm_medium: 'email' }),
    ).toBe('EMAIL');
  });

  it('SOCIAL via utm_source facebook (medium non payant)', () => {
    expect(
      classifyChannel({ utm_source: 'facebook', utm_medium: 'social' }),
    ).toBe('SOCIAL');
  });

  it('SOCIAL via referrer instagram (sans utm)', () => {
    expect(classifyChannel({ referrer: 'https://www.instagram.com/' })).toBe(
      'SOCIAL',
    );
  });

  it('ORGANIC via referrer google search (sans utm)', () => {
    expect(
      classifyChannel({ referrer: 'https://www.google.com/search?q=mazadtn' }),
    ).toBe('ORGANIC');
  });

  it('ORGANIC via utm_medium=organic', () => {
    expect(classifyChannel({ utm_source: 'bing', utm_medium: 'organic' })).toBe(
      'ORGANIC',
    );
  });

  it('REFERRER externe non moteur/social → REFERRAL', () => {
    expect(classifyChannel({ referrer: 'https://blog.example.com/post' })).toBe(
      'REFERRAL',
    );
  });

  it('UTM présent non classé → REFERRAL', () => {
    expect(
      classifyChannel({ utm_source: 'partenaire_x', utm_medium: 'partnership' }),
    ).toBe('REFERRAL');
  });

  it('DIRECT : aucun utm ni referrer', () => {
    expect(classifyChannel({})).toBe('DIRECT');
    expect(classifyChannel({ referrer: '' })).toBe('DIRECT');
  });

  it('referrerHost tolère les URLs malformées', () => {
    expect(referrerHost('google.com/x')).toContain('google.com');
    expect(referrerHost('not a url')).toBe('not a url');
    expect(referrerHost(null)).toBe('');
  });
});
