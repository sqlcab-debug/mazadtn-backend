import { AudienceService } from './audience.service';

/** G1.4A — Audience matching (déterministe). */
describe('G1.4A AudienceService', () => {
  const svc = new AudienceService();

  it('aucune règle → tout le monde', () => {
    expect(svc.matches({ userId: 'u1' }, [])).toBe(true);
  });

  it('all → toujours vrai', () => {
    expect(svc.matches({}, [{ audience_type: 'all' }])).toBe(true);
  });

  it('anonymous : vrai si pas d’userId', () => {
    expect(svc.matches({ anonId: 'a' }, [{ audience_type: 'anonymous' }])).toBe(true);
    expect(svc.matches({ userId: 'u1' }, [{ audience_type: 'anonymous' }])).toBe(false);
  });

  it('new_users / active_buyers / active_sellers', () => {
    expect(svc.matches({ isNewUser: true }, [{ audience_type: 'new_users' }])).toBe(true);
    expect(svc.matches({ isBuyer: true }, [{ audience_type: 'active_buyers' }])).toBe(true);
    expect(svc.matches({ isSeller: false }, [{ audience_type: 'active_sellers' }])).toBe(false);
  });

  it('segment via config', () => {
    expect(svc.matches({ segments: ['interest.pro_buyer'] }, [{ audience_type: 'segment', config: { segmentKey: 'interest.pro_buyer' } }])).toBe(true);
    expect(svc.matches({ segments: ['x'] }, [{ audience_type: 'segment', config: { segmentKey: 'y' } }])).toBe(false);
  });

  it('country/language/device/region (égalité insensible casse + liste)', () => {
    expect(svc.matches({ country: 'TN' }, [{ audience_type: 'country', config: { country: 'tn' } }])).toBe(true);
    expect(svc.matches({ language: 'fr' }, [{ audience_type: 'language', config: { languages: ['ar', 'fr'] } }])).toBe(true);
    expect(svc.matches({ device: 'mobile' }, [{ audience_type: 'device', config: { device: 'desktop' } }])).toBe(false);
    expect(svc.matches({ region: 'Tunis' }, [{ audience_type: 'region', config: { region: 'tunis' } }])).toBe(true);
  });

  it('plusieurs règles → OR (au moins une)', () => {
    expect(svc.matches({ isBuyer: true }, [{ audience_type: 'new_users' }, { audience_type: 'active_buyers' }])).toBe(true);
    expect(svc.matches({}, [{ audience_type: 'new_users' }, { audience_type: 'active_buyers' }])).toBe(false);
  });
});
