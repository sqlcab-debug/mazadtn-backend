/**
 * Tests unitaires des invariants critiques du Growth Engine (G0.3).
 * Mocks DataSource/config → pas de DB. Valident : campagne ACTIVE interdite sans
 * externalCalls, tracking bloqué sans consentement, kill switch. (Boot OFF / non-régression
 * vérifiés par le déploiement OFF — voir docs/growth-engine/G0.3/13-Tests.md.)
 */
import { ForbiddenException } from '@nestjs/common';
import { CampaignsService } from './campaigns/campaigns.service';
import { TrackingService } from './tracking/tracking.service';
import { GrowthGovernanceService } from './governance/growth-governance.service';
import { GROWTH_FLAGS } from '../growth-foundations/growth.constants';

const dsMock = (rows: any[] = []) => ({ query: jest.fn().mockResolvedValue(rows) }) as any;

describe('CampaignsService — ACTIVE interdit sans externalCalls', () => {
  it('refuse le passage ACTIVE si growth.externalCalls.enabled=false', async () => {
    const ds = dsMock([{ id: 'c1', name: 'x', channel: 'EMAIL', status: 'SHADOW' }]);
    const config = { isExternalCallsEnabled: async () => false } as any;
    const svc = new CampaignsService(ds, config);
    await expect(svc.update('c1', { status: 'ACTIVE' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('autorise ACTIVE si externalCalls=true', async () => {
    const ds = dsMock([{ id: 'c1', name: 'x', channel: 'EMAIL', status: 'SHADOW' }]);
    const config = { isExternalCallsEnabled: async () => true } as any;
    const svc = new CampaignsService(ds, config);
    await expect(svc.update('c1', { status: 'ACTIVE' })).resolves.toBeDefined();
  });
});

describe('TrackingService — consentement obligatoire pour le marketing', () => {
  it('DISABLED si tracking OFF', async () => {
    const svc = new TrackingService(dsMock(), { isTrackingEnabled: async () => false } as any, {} as any);
    expect((await svc.track({ eventType: 'x', destination: 'META_PIXEL' })).status).toBe('DISABLED');
  });

  it('BLOCKED_CONSENT pour une destination marketing sans opt-in', async () => {
    const consent = { hasConsent: async () => false } as any;
    const svc = new TrackingService(dsMock(), { isTrackingEnabled: async () => true } as any, consent);
    const r = await svc.track({ eventType: 'ViewContent', destination: 'META_PIXEL', userId: 'u1' });
    expect(r.status).toBe('BLOCKED_CONSENT');
    expect(r.shadow).toBe(true); // jamais d'appel externe
  });

  it('SHADOW autorisé pour analytics interne sans consentement', async () => {
    const svc = new TrackingService(dsMock(), { isTrackingEnabled: async () => true } as any, { hasConsent: async () => false } as any);
    const r = await svc.track({ eventType: 'pageview', destination: 'INTERNAL_ANALYTICS' });
    expect(r.status).toBe('SHADOW');
  });
});

describe('GrowthGovernanceService — Kill Switch', () => {
  it('coupe campaigns + externalCalls + tracking et force monitorOnly', async () => {
    const set = jest.fn().mockResolvedValue(undefined);
    const settings = { set } as any;
    const config = { invalidate: jest.fn() } as any;
    const svc = new GrowthGovernanceService(dsMock(), settings, config);
    const res = await svc.killSwitch({ sub: 'admin1', role: 'admin' }, 'incident');
    expect(res[GROWTH_FLAGS.CAMPAIGNS]).toBe(false);
    expect(res[GROWTH_FLAGS.EXTERNAL_CALLS]).toBe(false);
    expect(res[GROWTH_FLAGS.MONITOR_ONLY]).toBe(true);
    expect(set).toHaveBeenCalledWith(GROWTH_FLAGS.EXTERNAL_CALLS, 'false');
    expect(config.invalidate).toHaveBeenCalled();
  });
});
