import { validateContentPolicy } from './content-policy.validator';
import { SafeLotMarketingContext } from '../ai-provider/ai-provider.types';

const ctx = (o: Partial<SafeLotMarketingContext> = {}): SafeLotMarketingContext => ({
  hasTitle: true, title: 'JCB', description: 'chariot', category: 'BTP', subcategory: null,
  brand: 'JCB', model: 'TLT35', year: 2004, condition: 'bon', locationGeneral: 'Sfax',
  startingPrice: 15000, reservePrice: null, currency: 'TND', auctionStart: null, auctionEnd: null,
  imageCount: 3, sellerType: 'pro', viewCount: 10, favoriteCount: 0, bidCount: 0, uniqueBidders: 0, ...o,
});

describe('validateContentPolicy', () => {
  it('contenu propre → valide', () => {
    expect(validateContentPolicy({ headline: 'JCB aux enchères', cta: 'Enchérir' }, ctx()).valid).toBe(true);
  });
  it('email injecté → invalide', () => {
    const r = validateContentPolicy({ body: 'contact vend@x.com' }, ctx());
    expect(r.valid).toBe(false); expect(r.issues.join(' ')).toMatch(/email/);
  });
  it('URL externe → invalide', () => {
    const r = validateContentPolicy({ body: 'voir http://autre-site.com' }, ctx());
    expect(r.valid).toBe(false); expect(r.issues.join(' ')).toMatch(/URL/i);
  });
  it('claim garantie non vérifié → invalide', () => {
    const r = validateContentPolicy({ body: 'garantie 12 mois incluse' }, ctx({ description: 'chariot sans mention' }));
    expect(r.valid).toBe(false); expect(r.issues.join(' ')).toMatch(/garantie/);
  });
  it('prix incompatible → invalide', () => {
    const r = validateContentPolicy({ body: 'prix 99000 dinars ferme' }, ctx({ startingPrice: 15000 }));
    expect(r.valid).toBe(false);
  });
  it('contenu vide → invalide', () => {
    expect(validateContentPolicy({}, ctx()).valid).toBe(false);
  });
});
