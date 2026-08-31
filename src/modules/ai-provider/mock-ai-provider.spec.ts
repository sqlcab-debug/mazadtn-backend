import { MockAiProvider } from './mock-ai-provider';
import { AIGenerationType, SafeLotMarketingContext } from './ai-provider.types';

const ctx = (o: Partial<SafeLotMarketingContext> = {}): SafeLotMarketingContext => ({
  hasTitle: true, title: 'JCB TLT35', description: 'chariot télescopique', category: 'Engins BTP',
  subcategory: null, brand: 'JCB', model: 'TLT35', year: 2004, condition: 'bon',
  locationGeneral: 'Sfax', startingPrice: 15000, reservePrice: null, currency: 'TND',
  auctionStart: null, auctionEnd: null, imageCount: 2, sellerType: 'pro',
  viewCount: 0, favoriteCount: 0, bidCount: 0, uniqueBidders: 0, ...o,
});

const mock = new MockAiProvider();

describe('MockAiProvider', () => {
  it('analyse : sortie structurée valide (status OK)', async () => {
    const r = await mock.generateStructured({ generationType: AIGenerationType.LOT_ANALYSIS, promptName: 'LOT_ANALYSIS_V1', promptVersion: 1, language: 'fr', context: ctx() });
    expect(r.status).toBe('OK');
    expect(Array.isArray(r.data.sellingPoints)).toBe(true);
    expect(['LOW', 'MEDIUM', 'HIGH']).toContain(r.data.confidence);
  });
  it('ANTI-HALLUCINATION : n’invente pas année/capacité/garantie', async () => {
    const r = await mock.generateStructured({ generationType: AIGenerationType.LOT_ANALYSIS, promptName: 'LOT_ANALYSIS_V1', promptVersion: 1, language: 'fr', context: ctx({ year: 2004 }) });
    const s = JSON.stringify(r.data);
    expect(s).not.toMatch(/2006|2007/);
    expect(s).not.toMatch(/5\s?t\b/i);
    expect(s.toLowerCase()).not.toMatch(/garantie|certification|12 mois/);
  });
  it('signale les données manquantes', async () => {
    const r = await mock.generateStructured({ generationType: AIGenerationType.LOT_ANALYSIS, promptName: 'LOT_ANALYSIS_V1', promptVersion: 1, language: 'fr', context: ctx({ brand: null, model: null, year: null }) });
    expect(r.data.missingInformation.join(' ')).toMatch(/marque|modèle|année/);
  });
  it('multilingue : arabe UTF-8 valide', async () => {
    const r = await mock.generateStructured({ generationType: AIGenerationType.MARKETING_CONTENT, promptName: 'MARKETING_CONTENT_V1', promptVersion: 1, language: 'ar', channel: 'facebook', variant: 'A', context: ctx() });
    expect(r.status).toBe('OK');
    expect(JSON.stringify(r.data)).toMatch(/[؀-ۿ]/); // caractères arabes présents
  });
  it('canaux : facebook/linkedin/email/seo/tiktok/instagram produisent des fields', async () => {
    for (const ch of ['facebook','instagram','tiktok','linkedin','email','seo'] as const) {
      const type = ch === 'seo' ? AIGenerationType.SEO_CONTENT : AIGenerationType.MARKETING_CONTENT;
      const r = await mock.generateStructured({ generationType: type, promptName: 'MARKETING_CONTENT_V1', promptVersion: 1, language: 'fr', channel: ch, variant: 'A', context: ctx() });
      expect(r.status).toBe('OK');
      expect(r.data.fields && typeof r.data.fields === 'object').toBe(true);
    }
  });
  it('script vidéo : scenes + cta', async () => {
    const r = await mock.generateStructured({ generationType: AIGenerationType.VIDEO_SCRIPT, promptName: 'VIDEO_SCRIPT_V1', promptVersion: 1, language: 'en', context: ctx() });
    expect(r.status).toBe('OK');
    expect(r.data.scenes.length).toBeGreaterThan(0);
  });
  it('usage tokens/cost présents (cost 0 en mock)', async () => {
    const r = await mock.generateStructured({ generationType: AIGenerationType.LOT_ANALYSIS, promptName: 'LOT_ANALYSIS_V1', promptVersion: 1, language: 'fr', context: ctx() });
    expect(r.usage.costEstimate).toBe(0);
    expect(r.usage.outputTokens).toBeGreaterThan(0);
  });
});
