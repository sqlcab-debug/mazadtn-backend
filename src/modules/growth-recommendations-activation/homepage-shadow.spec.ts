import { RecommendationHomepageShadowService } from './homepage-shadow.service';
import { ExposureContext } from './activation.constants';

/** G1.3 — Homepage shadow consumer (personnalisé / fallback / anonyme). */
describe('G1.3 RecommendationHomepageShadowService', () => {
  function make(flags: { enabled: boolean; activation: boolean; homepage: boolean; exposure?: boolean }, hasProfile: boolean) {
    const config = {
      isEnabled: jest.fn(async () => flags.enabled),
      isRecoActivationEnabled: jest.fn(async () => flags.activation),
      isRecoHomepageEnabled: jest.fn(async () => flags.homepage),
      isRecoExposureEnabled: jest.fn(async () => !!flags.exposure),
    } as any;
    const ds = { query: jest.fn(async () => (hasProfile ? [{ '?column?': 1 }] : [])) } as any;
    const reco = { recommend: jest.fn(async () => ({ items: [{ lotId: 'L1', score: 80, explanation: [] }] })) } as any;
    const fallback = { compute: jest.fn(async (reason: string) => ({ fallback: true, reason, items: [{ lotId: 'F1', score: 20 }] })) } as any;
    const exposure = { writeExposures: jest.fn(async () => 1) } as any;
    return { svc: new RecommendationHomepageShadowService(ds, config, reco, fallback, exposure), reco, fallback, exposure };
  }

  it('gate OFF → disabled', async () => {
    const { svc } = make({ enabled: true, activation: false, homepage: true }, true);
    const r = await svc.forUser('U1');
    expect(r.disabled).toBe(true);
  });

  it('utilisateur avec profil → recommandations personnalisées', async () => {
    const { svc, reco } = make({ enabled: true, activation: true, homepage: true }, true);
    const r = await svc.forUser('U1');
    expect(reco.recommend).toHaveBeenCalled();
    expect(r.personalized).toBe(true);
    expect(r.context).toBe(ExposureContext.HOMEPAGE_USER);
    expect(svc.getStats().personalized).toBe(1);
  });

  it('utilisateur sans profil → fallback explicable', async () => {
    const { svc, fallback } = make({ enabled: true, activation: true, homepage: true }, false);
    const r = await svc.forUser('U2');
    expect(fallback.compute).toHaveBeenCalled();
    expect(r.fallback).toBe(true);
    expect(svc.getStats().fallback).toBe(1);
  });

  it('visiteur anonyme → fallback anonyme', async () => {
    const { svc, fallback } = make({ enabled: true, activation: true, homepage: true }, false);
    const r = await svc.forUser(null);
    expect(fallback.compute).toHaveBeenCalled();
    expect(r.context).toBe(ExposureContext.HOMEPAGE_ANON);
    expect(svc.getStats().anonymous).toBe(1);
  });

  it('journalise les expositions si le flag exposure est ON', async () => {
    const { svc, exposure } = make({ enabled: true, activation: true, homepage: true, exposure: true }, true);
    await svc.forUser('U1');
    expect(exposure.writeExposures).toHaveBeenCalled();
  });

  it('ne journalise PAS les expositions si exposure OFF', async () => {
    const { svc, exposure } = make({ enabled: true, activation: true, homepage: true, exposure: false }, true);
    await svc.forUser('U1');
    expect(exposure.writeExposures).not.toHaveBeenCalled();
  });
});
