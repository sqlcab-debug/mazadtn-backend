/**
 * P0-8 — Audit chain lock (bounded global lock).
 *
 * Vérifie : (a) un lock_timeout est posé AVANT l'acquisition du lock advisory ;
 * (b) deux écritures séquentielles chaînent correctement (linkage) ;
 * (c) verifyChain détecte un fork. DataSource mockée (simulation en mémoire de
 * mazadtn.activity_logs) — pas de DB réelle.
 */
import { ActivityLogChainService } from '../../src/modules/versioning/activity-log-chain.service';

function makeMockDataSource() {
  const store: any[] = [];
  const events: string[] = [];
  let counter = 0;

  const manager = {
    query: async (sql: string, params?: any[]) => {
      if (/SET LOCAL/i.test(sql)) {
        events.push('setlocal');
        return [];
      }
      if (/pg_advisory_xact_lock/i.test(sql)) {
        events.push('lock');
        return [];
      }
      if (/^\s*SELECT current_hash\s+FROM mazadtn\.activity_logs/i.test(sql)) {
        events.push('tip');
        const last = store[store.length - 1];
        return last ? [{ current_hash: last.current_hash }] : [];
      }
      if (/INSERT INTO mazadtn\.activity_logs/i.test(sql)) {
        events.push('insert');
        const p = params || [];
        const row = {
          id: `log-${++counter}`,
          action: p[0],
          entity_id: p[2],
          actor_id: p[4],
          payload_hash: p[18],
          previous_hash: p[19],
          current_hash: p[20],
        };
        store.push(row);
        return [{ id: row.id }];
      }
      return [];
    },
  };

  const ds: any = {
    transaction: async (cb: any) => cb(manager),
    query: async (sql: string) => {
      // verifyChain — relecture complète en ordre d'insertion
      if (/FROM mazadtn\.activity_logs/i.test(sql)) {
        return store.map((r) => ({ ...r }));
      }
      return [];
    },
    __store: store,
    __events: events,
  };
  return ds;
}

describe('P0-8 — bounded global audit lock', () => {
  it('pose un lock_timeout AVANT le lock advisory', async () => {
    const ds = makeMockDataSource();
    const svc = new ActivityLogChainService(ds);
    await svc.writeChainedLog({ action: 'CREATE', entityType: 'sale', entityId: 'e1', actorId: 'u1' });

    const events: string[] = ds.__events;
    expect(events).toContain('setlocal');
    expect(events).toContain('lock');
    // Le premier SET LOCAL précède l'acquisition du lock advisory.
    expect(events.indexOf('setlocal')).toBeLessThan(events.indexOf('lock'));
    // Et le lock précède la lecture du tip puis l'insertion.
    expect(events.indexOf('lock')).toBeLessThan(events.indexOf('tip'));
    expect(events.indexOf('tip')).toBeLessThan(events.indexOf('insert'));
  });

  it('deux écritures séquentielles chaînent correctement (linkage global)', async () => {
    const ds = makeMockDataSource();
    const svc = new ActivityLogChainService(ds);
    const a = await svc.writeChainedLog({ action: 'CREATE', entityType: 'sale', entityId: 'e1', actorId: 'u1' });
    const b = await svc.writeChainedLog({ action: 'UPDATE', entityType: 'sale', entityId: 'e2', actorId: 'u2' });

    const store: any[] = ds.__store;
    expect(store).toHaveLength(2);
    // Genesis : 1er log sans previous_hash
    expect(store[0].previous_hash).toBeNull();
    // 2e log chaîné sur le 1er
    expect(store[1].previous_hash).toBe(store[0].current_hash);
    expect(b.currentHash).toBe(store[1].current_hash);
    expect(a.currentHash).toBe(store[0].current_hash);

    const res = await svc.verifyChain();
    expect(res.valid).toBe(true);
    expect(res.checked).toBe(2);
  });

  it('verifyChain détecte un fork (previous_hash incohérent)', async () => {
    const ds = makeMockDataSource();
    const svc = new ActivityLogChainService(ds);
    await svc.writeChainedLog({ action: 'CREATE', entityType: 'sale', entityId: 'e1', actorId: 'u1' });
    await svc.writeChainedLog({ action: 'UPDATE', entityType: 'sale', entityId: 'e2', actorId: 'u2' });

    // Corruption : on casse le lien du 2e maillon (simule un fork / altération)
    ds.__store[1].previous_hash = 'FORKED_LINK';

    const res = await svc.verifyChain();
    expect(res.valid).toBe(false);
    expect(res.firstBrokenId).toBe(ds.__store[1].id);
  });
});
