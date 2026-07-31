import { SegmentEnrichmentService, ProfileFacts } from './segment-enrichment.service';
import { INTEREST_SEGMENTS, ActivityLevel } from '../growth-interests.constants';

/** G1.2A — Dérivation des segments (logique pure computeSegments). */
describe('G1.2A SegmentEnrichmentService.computeSegments', () => {
  const svc = new SegmentEnrichmentService({} as any);
  const base = (over: Partial<ProfileFacts>): ProfileFacts => ({
    topCategory: null, budgetBand: null, activityLevel: ActivityLevel.MEDIUM,
    eventCount: 5, behavior: [], categories: [], ...over,
  });

  it('acheteur professionnel si paiements forts', () => {
    const s = svc.computeSegments(base({ behavior: [{ key: 'payments', score_0_100: 80 }] }));
    expect(s).toContain(INTEREST_SEGMENTS.PRO_BUYER);
  });

  it('acheteur occasionnel si quelques achats', () => {
    const s = svc.computeSegments(base({ behavior: [{ key: 'won', score_0_100: 10 }] }));
    expect(s).toContain(INTEREST_SEGMENTS.OCCASIONAL_BUYER);
  });

  it('budget élevé / faible selon la bande', () => {
    expect(svc.computeSegments(base({ budgetBand: '100k+' }))).toContain(INTEREST_SEGMENTS.HIGH_BUDGET);
    expect(svc.computeSegments(base({ budgetBand: '0-1k' }))).toContain(INTEREST_SEGMENTS.LOW_BUDGET);
  });

  it('très actif / faible activité selon le niveau', () => {
    expect(svc.computeSegments(base({ activityLevel: ActivityLevel.HIGH }))).toContain(INTEREST_SEGMENTS.VERY_ACTIVE);
    expect(svc.computeSegments(base({ activityLevel: ActivityLevel.DORMANT }))).toContain(INTEREST_SEGMENTS.LOW_ACTIVITY);
  });

  it('collectionneur si forte concentration catégorielle + activité', () => {
    const s = svc.computeSegments(base({
      behavior: [{ key: 'bids', score_0_100: 50 }],
      categories: [{ key: 'c1', score_0_100: 80 }, { key: 'c2', score_0_100: 30 }],
    }));
    expect(s).toContain(INTEREST_SEGMENTS.COLLECTOR);
  });

  it('spécialiste automobile via le nom de catégorie', () => {
    const s = svc.computeSegments(base({ topCategory: 'c1' }), 'Voitures et véhicules');
    expect(s).toContain(INTEREST_SEGMENTS.SPECIALIST_AUTO);
  });

  it('spécialiste immobilier via le nom de catégorie', () => {
    const s = svc.computeSegments(base({ topCategory: 'c2' }), 'Immobilier - Terrains');
    expect(s).toContain(INTEREST_SEGMENTS.SPECIALIST_REALESTATE);
  });
});
