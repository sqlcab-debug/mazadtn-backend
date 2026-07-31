import { GrowthWiringService } from './growth-wiring.service';
import { GrowthDomainMessage } from '../../../common/growth-events';

/**
 * G1.0 — GrowthWiringService (Shadow Worker inline).
 *
 * Invariants vérifiés :
 *  1) Growth OFF  → sortie immédiate, AUCUNE écriture (outbox/bus/queue/shadow).
 *  2) Growth ON   → outbox + bus + queue + 2 écritures growth_* (tracking + audit),
 *                   destination INTERNAL_ANALYTICS, shadow=true. AUCUN appel externe.
 *  3) PII interdite retirée du payload avant écriture shadow.
 *  4) Ne lève JAMAIS (une panne interne n'impacte pas le métier).
 */
describe('G1.0 GrowthWiringService (shadow)', () => {
  function makeService(opts: { enabled: boolean; forbidden?: string[] }) {
    const queries: Array<{ sql: string; params: any[] }> = [];
    const ds = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        queries.push({ sql, params });
        if (/growth_event_schemas/i.test(sql)) {
          return [{ schema_json: { forbidden: opts.forbidden ?? [] }, is_pii_safe: true, consumers: [] }];
        }
        return [];
      }),
    } as any;
    const config = { isEnabled: jest.fn(async () => opts.enabled) } as any;
    const outbox = { enqueue: jest.fn(async () => undefined) } as any;
    const bus = { publish: jest.fn(async () => undefined) } as any;
    const producer = { add: jest.fn(async () => undefined) } as any;
    const consent = { hasConsent: jest.fn(async () => true) } as any;
    const svc = new GrowthWiringService(ds, config, outbox, bus, producer, consent);
    return { svc, ds, config, outbox, bus, producer, consent, queries };
  }

  const msg = (over: Partial<GrowthDomainMessage> = {}): GrowthDomainMessage => ({
    type: 'bid.placed',
    payload: { lotId: 'L1', amount: 100 },
    userId: 'U1',
    ...over,
  });

  it('Growth OFF → aucune écriture (gate court-circuit)', async () => {
    const { svc, outbox, bus, producer, ds } = makeService({ enabled: false });
    await svc.onDomainEvent(msg());
    expect(outbox.enqueue).not.toHaveBeenCalled();
    expect(bus.publish).not.toHaveBeenCalled();
    expect(producer.add).not.toHaveBeenCalled();
    expect(ds.query).not.toHaveBeenCalled();
    expect(svc.getStats().received).toBe(0);
  });

  it('Growth ON → outbox + bus + queue + 2 écritures growth_* shadow', async () => {
    const { svc, outbox, bus, producer, queries } = makeService({ enabled: true });
    await svc.onDomainEvent(msg());

    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(bus.publish).toHaveBeenCalledTimes(1);
    expect(producer.add).toHaveBeenCalledTimes(1);

    const tracking = queries.find((q) => /INSERT INTO mazadtn\.growth_tracking_events/i.test(q.sql));
    const audit = queries.find((q) => /INSERT INTO mazadtn\.growth_governance_audit/i.test(q.sql));
    expect(tracking).toBeDefined();
    expect(audit).toBeDefined();
    // Destination interne + shadow (jamais d'action externe)
    expect(tracking!.sql).toMatch(/INTERNAL_ANALYTICS/);
    expect(tracking!.sql).toMatch(/'SHADOW'/);
    expect(svc.getStats().processed).toBe(1);
  });

  it('retire la PII interdite du payload avant écriture shadow', async () => {
    const { svc, queries } = makeService({ enabled: true, forbidden: ['email'] });
    await svc.onDomainEvent(msg({ payload: { lotId: 'L1', email: 'secret@x.tn' } }));

    const tracking = queries.find((q) => /growth_tracking_events/i.test(q.sql));
    const payloadJson = tracking!.params.find((p) => typeof p === 'string' && p.includes('lotId'));
    expect(payloadJson).toBeDefined();
    expect(payloadJson).not.toContain('secret@x.tn');
    expect(svc.getStats().piiStripped).toBe(1);
  });

  it('ne lève JAMAIS si une écriture interne échoue (métier protégé)', async () => {
    const { svc, outbox } = makeService({ enabled: true });
    (outbox.enqueue as jest.Mock).mockRejectedValueOnce(new Error('db down'));
    await expect(svc.onDomainEvent(msg())).resolves.toBeUndefined();
    expect(svc.getStats().rejected).toBe(1);
  });
});
