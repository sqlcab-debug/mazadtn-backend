import { ForbiddenException } from '@nestjs/common';
import { MarketingContentService } from './marketing-content.service';

const lotRow = [{
  title: 'JCB TLT35', description: 'chariot télescopique '.repeat(10), location_governorate: 'Sfax',
  starting_price: 15000, reserve_price: 20000, starts_at: null, ends_at: '2099-01-01',
  view_count: 100, bid_count: 4, category: 'Engins BTP', image_count: 5, favorite_count: 2,
  unique_bidders: 3, seller_type: 'pro',
}];

function svc(opts: { enabled?: boolean; providerThrows?: boolean } = {}) {
  const ds: any = { query: jest.fn(async (sql: string) => (/SELECT l\.title/.test(sql) ? lotRow : [{ id: 'gen-1' }])) };
  const ai: any = {
    provider: 'mock', model: 'mock', name: 'mock',
    generateStructured: jest.fn(async () => {
      if (opts.providerThrows) throw new Error('provider down');
      return { data: { summary: 's', sellingPoints: [], potentialConcerns: [], targetProfiles: [], marketingAngles: [], missingInformation: [], recommendedChannels: [], contentRisks: [], confidence: 'LOW' }, usage: { inputTokens: 1, outputTokens: 1, costEstimate: 0 }, provider: 'mock', model: 'mock', promptName: 'LOT_ANALYSIS_V1', promptVersion: 1, latencyMs: 1, status: 'OK' };
    }),
  };
  const config: any = {
    isAiEnabled: async () => opts.enabled !== false,
    isAiMarketingContentEnabled: async () => true,
    isAiReadinessEnabled: async () => true,
  };
  const events: any = { emit: () => true };
  return { s: new MarketingContentService(ds, ai, config, events), ai };
}

describe('MarketingContentService — gating & fail-safe', () => {
  it('IA désactivée → ForbiddenException, aucun appel provider', async () => {
    const { s, ai } = svc({ enabled: false });
    await expect(s.analyzeLot('lot1', 'fr')).rejects.toBeInstanceOf(ForbiddenException);
    expect(ai.generateStructured).not.toHaveBeenCalled();
  });
  it('panne provider → status FAILED (jamais de throw métier)', async () => {
    const { s } = svc({ providerThrows: true });
    const r = await s.analyzeLot('lot1', 'fr');
    expect(r.status).toBe('FAILED');
    expect(r.analysis).toBeNull();
  });
  it('nominal → status OK + analyse structurée', async () => {
    const { s } = svc();
    const r = await s.analyzeLot('lot1', 'fr');
    expect(r.status).toBe('OK');
    expect(Array.isArray(r.analysis.sellingPoints)).toBe(true);
  });
});
