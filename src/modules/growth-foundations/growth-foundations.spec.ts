/**
 * Tests unitaires des invariants « purs » des fondations Growth (G0.2).
 * Ne nécessitent NI Redis NI base : valident le gating, BaseEvent, l'idempotence
 * fallback. Les tests d'intégration (Redis/BullMQ), e2e et de charge s'exécutent
 * en CI avec un Redis provisionné (voir docs/growth-engine/G0.2/10-Tests.md).
 */
import { GenericEvent } from './events/base-event';
import { GrowthConfigService } from './config/growth-config.service';
import { IdempotencyService } from './idempotency/idempotency.service';
import { GrowthEventType } from './growth.constants';

describe('BaseEvent', () => {
  it('génère des métadonnées complètes + un checksum déterministe', () => {
    const e = new GenericEvent({
      eventId: 'fixed-id',
      eventType: GrowthEventType.GROWTH_TEST_PING,
      occurredAt: '2026-07-08T00:00:00.000Z',
      payload: { a: 1 },
    });
    expect(e.metadata.eventId).toBe('fixed-id');
    expect(e.metadata.eventVersion).toBe(1);
    expect(e.metadata.correlationId).toBe('fixed-id'); // défaut = eventId
    const c1 = e.checksum();
    const c2 = new GenericEvent({
      eventId: 'fixed-id',
      eventType: GrowthEventType.GROWTH_TEST_PING,
      occurredAt: '2026-07-08T00:00:00.000Z',
      payload: { a: 1 },
    }).checksum();
    expect(c1).toBe(c2); // déterministe
    expect(c1).toHaveLength(64); // SHA-256 hex
  });
});

describe('GrowthConfigService (gating)', () => {
  const makeConfig = (env: Record<string, string>) =>
    ({ get: (k: string) => env[k] }) as any;
  const makeSettings = (flags: Record<string, string>) =>
    ({ get: async (k: string) => (k in flags ? { value: flags[k] } : null) }) as any;

  it('OFF par défaut : isEnabled=false, isMonitorOnly=true (prudence)', async () => {
    const cfg = new GrowthConfigService(makeConfig({}), makeSettings({}));
    expect(await cfg.isEnabled()).toBe(false);
    expect(await cfg.isMonitorOnly()).toBe(true);
    expect(cfg.workersEnabledAtBoot).toBe(false);
    expect(cfg.redisConfiguredAtBoot).toBe(false);
    expect(cfg.outboxRelayEnabledAtBoot).toBe(false);
  });

  it('workersEnabledAtBoot exige ENV=true ET Redis configuré', () => {
    expect(
      new GrowthConfigService(makeConfig({ GROWTH_WORKERS_ENABLED: 'true' }), makeSettings({}))
        .workersEnabledAtBoot,
    ).toBe(false); // pas de Redis → false
    expect(
      new GrowthConfigService(
        makeConfig({ GROWTH_WORKERS_ENABLED: 'true', GROWTH_REDIS_HOST: 'r' }),
        makeSettings({}),
      ).workersEnabledAtBoot,
    ).toBe(true);
  });

  it('capacité OFF si Growth OFF ou monitorOnly (shadow)', async () => {
    // Growth ON mais shadow → capacité OFF
    const shadow = new GrowthConfigService(
      makeConfig({}),
      makeSettings({ 'growth.enabled': 'true', 'growth.monitorOnly': 'true', 'growth.email.enabled': 'true' }),
    );
    expect(await shadow.isCapabilityEnabled('email')).toBe(false);
    // Growth ON, non-shadow, capacité ON → true
    const active = new GrowthConfigService(
      makeConfig({}),
      makeSettings({ 'growth.enabled': 'true', 'growth.monitorOnly': 'false', 'growth.email.enabled': 'true' }),
    );
    expect(await active.isCapabilityEnabled('email')).toBe(true);
  });
});

describe('IdempotencyService (fallback mémoire, sans Redis)', () => {
  const noRedis = { getConnection: () => null } as any;

  it('acquire renvoie true la 1ʳᵉ fois, false ensuite (doublon)', async () => {
    const idem = new IdempotencyService(noRedis);
    expect(await idem.acquire('k1')).toBe(true);
    expect(await idem.acquire('k1')).toBe(false);
    expect(await idem.acquire('k2')).toBe(true);
  });

  it('release réautorise la clé', async () => {
    const idem = new IdempotencyService(noRedis);
    expect(await idem.acquire('k3')).toBe(true);
    await idem.release('k3');
    expect(await idem.acquire('k3')).toBe(true);
  });
});
