import { computeReadiness } from './marketing-readiness';
import { SafeLotMarketingContext } from '../ai-provider/ai-provider.types';

const base = (o: Partial<SafeLotMarketingContext> = {}): SafeLotMarketingContext => ({
  hasTitle: true, title: 'JCB TLT35', description: 'x'.repeat(220), category: 'Véhicules',
  subcategory: 'Engins', brand: 'JCB', model: 'TLT35', year: 2004, condition: 'bon',
  locationGeneral: 'Sfax', startingPrice: 15000, reservePrice: 20000, currency: 'TND',
  auctionStart: null, auctionEnd: '2099-01-01T00:00:00Z', imageCount: 5, sellerType: 'pro',
  viewCount: 100, favoriteCount: 3, bidCount: 4, uniqueBidders: 3, ...o,
});

describe('computeReadiness (déterministe)', () => {
  it('lot complet → score élevé, pas de blocage', () => {
    const r = computeReadiness(base());
    expect(r.overallScore).toBeGreaterThanOrEqual(80);
    expect(r.blockingIssues.length).toBe(0);
  });
  it('déterministe (même entrée → même score)', () => {
    expect(computeReadiness(base()).overallScore).toBe(computeReadiness(base()).overallScore);
  });
  it('sans photo → blocage + score plus bas', () => {
    const r = computeReadiness(base({ imageCount: 0 }));
    expect(r.blockingIssues).toContain('Aucune photo');
    expect(r.overallScore).toBeLessThan(computeReadiness(base()).overallScore);
  });
  it('description courte → action recommandée', () => {
    const r = computeReadiness(base({ description: 'court' }));
    expect(r.reasons.join(' ')).toMatch(/courte/i);
  });
  it('prix départ absent → blocage', () => {
    const r = computeReadiness(base({ startingPrice: null }));
    expect(r.blockingIssues).toContain('Prix de départ absent');
  });
  it('aucun signal → engagement N/A (jamais 0 négatif)', () => {
    const r = computeReadiness(base({ viewCount: 0, bidCount: 0, favoriteCount: 0 }));
    expect(r.dimensions.engagement).toBe('N/A');
  });
  it('titre manquant → blocage', () => {
    const r = computeReadiness(base({ hasTitle: false, title: '' }));
    expect(r.blockingIssues).toContain('Titre manquant');
  });
});
