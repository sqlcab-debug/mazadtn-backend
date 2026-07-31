/**
 * Tests unitaires ActivityLogChainService (PHASE 3B).
 */
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { ActivityLogChainService } from './activity-log-chain.service';

describe('ActivityLogChainService — PHASE 3B (hash chain activity_logs)', () => {
  let service: ActivityLogChainService;
  let dataSource: any;

  beforeEach(async () => {
    dataSource = {
      transaction: jest.fn(async (fn) =>
        fn({
          query: jest.fn().mockResolvedValue([]),
        }),
      ),
      query: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ActivityLogChainService,
        { provide: getDataSourceToken(), useValue: dataSource },
      ],
    }).compile();

    service = module.get<ActivityLogChainService>(ActivityLogChainService);
  });

  describe('computeChainHash', () => {
    test('déterministe', () => {
      const args = {
        previousHash: 'prev',
        payloadHash: 'p1',
        action: 'sale.create',
        entityId: 'sale-1',
        actorId: 'user-1',
      };
      expect(service.computeChainHash(args)).toBe(service.computeChainHash(args));
      expect(service.computeChainHash(args)).toMatch(/^[a-f0-9]{64}$/);
    });

    test('changement de previousHash → hash change', () => {
      const args = {
        previousHash: null,
        payloadHash: 'p1',
        action: 'a',
        entityId: 'e',
        actorId: 'u',
      };
      const h1 = service.computeChainHash(args);
      const h2 = service.computeChainHash({ ...args, previousHash: 'xxx' });
      expect(h1).not.toBe(h2);
    });

    test('changement d\'action → hash change (anti-rejouage)', () => {
      const h1 = service.computeChainHash({ previousHash: null, payloadHash: 'p', action: 'create', entityId: 'e', actorId: 'u' });
      const h2 = service.computeChainHash({ previousHash: null, payloadHash: 'p', action: 'delete', entityId: 'e', actorId: 'u' });
      expect(h1).not.toBe(h2);
    });
  });

  describe('computePayloadHash', () => {
    test('snapshots sémantiquement égaux → même hash (clés inversées)', () => {
      const p1 = service.computePayloadHash({
        action: 'sale.publish',
        snapshotBefore: { status: 'pending', title: 'A' },
        snapshotAfter: { title: 'A', status: 'active' },
      });
      const p2 = service.computePayloadHash({
        action: 'sale.publish',
        snapshotBefore: { title: 'A', status: 'pending' },
        snapshotAfter: { status: 'active', title: 'A' },
      });
      expect(p1).toBe(p2);
    });

    test('snapshots différents → hash différents', () => {
      const p1 = service.computePayloadHash({ action: 'a', snapshotBefore: { x: 1 }, snapshotAfter: { x: 2 } });
      const p2 = service.computePayloadHash({ action: 'a', snapshotBefore: { x: 1 }, snapshotAfter: { x: 3 } });
      expect(p1).not.toBe(p2);
    });
  });

  describe('writeChainedLog', () => {
    test('1er log : previous_hash = null, current_hash défini', async () => {
      const fakeManager = {
        query: jest.fn(),
      };
      // P0-8 : dispatch par contenu SQL (résilient à l'ajout de SET LOCAL avant le lock)
      fakeManager.query.mockImplementation(async (sql: string) => {
        if (/SET LOCAL/i.test(sql)) return [];
        if (/pg_advisory_xact_lock/i.test(sql)) return [];
        if (/SELECT current_hash/i.test(sql)) return []; // aucun log précédent
        if (/INSERT INTO mazadtn\.activity_logs/i.test(sql)) return [{ id: 'log-1' }];
        return [];
      });
      dataSource.transaction = jest.fn(async (fn) => fn(fakeManager));

      const result = await service.writeChainedLog({
        action: 'sale.create',
        entityType: 'sale',
        entityId: 'sale-uuid-1',
        actorId: 'user-1',
        actorRole: 'admin',
      });

      expect(result.id).toBe('log-1');
      expect(result.currentHash).toMatch(/^[a-f0-9]{64}$/);

      // Inspecte le INSERT pour vérifier les paramètres clés
      const insertCall = fakeManager.query.mock.calls.find((c) =>
        /INSERT INTO mazadtn\.activity_logs/.test(c[0]),
      );
      expect(insertCall).toBeDefined();
      const params = insertCall[1];
      // previous_hash = null (1er log)
      expect(params[19]).toBeNull();
      // current_hash = result.currentHash
      expect(params[20]).toBe(result.currentHash);
    });

    test('2e log : previous_hash = current_hash du précédent', async () => {
      const previousCurrentHash = 'a'.repeat(64);
      const fakeManager = {
        query: jest.fn(),
      };
      // P0-8 : dispatch par contenu SQL (résilient à l'ajout de SET LOCAL avant le lock)
      fakeManager.query.mockImplementation(async (sql: string) => {
        if (/SET LOCAL/i.test(sql)) return [];
        if (/pg_advisory_xact_lock/i.test(sql)) return [];
        if (/SELECT current_hash/i.test(sql)) return [{ current_hash: previousCurrentHash }];
        if (/INSERT INTO mazadtn\.activity_logs/i.test(sql)) return [{ id: 'log-2' }];
        return [];
      });
      dataSource.transaction = jest.fn(async (fn) => fn(fakeManager));

      const result = await service.writeChainedLog({
        action: 'sale.update',
        entityType: 'sale',
        entityId: 'sale-uuid-1',
        actorId: 'user-1',
      });

      const insertCall = fakeManager.query.mock.calls.find((c) =>
        /INSERT INTO mazadtn\.activity_logs/.test(c[0]),
      );
      const params = insertCall[1];
      expect(params[19]).toBe(previousCurrentHash); // previous_hash chaîné
      expect(params[20]).toBe(result.currentHash); // current_hash
      expect(result.currentHash).not.toBe(previousCurrentHash);
    });
  });

  describe('verifyChain', () => {
    test('chaîne intacte → valid:true', async () => {
      const log1Payload = 'pH1';
      const log1Current = service.computeChainHash({
        previousHash: null,
        payloadHash: log1Payload,
        action: 'sale.create',
        entityId: 'sale-1',
        actorId: 'user-1',
      });
      const log2Payload = 'pH2';
      const log2Current = service.computeChainHash({
        previousHash: log1Current,
        payloadHash: log2Payload,
        action: 'sale.update',
        entityId: 'sale-1',
        actorId: 'user-2',
      });
      dataSource.query = jest.fn().mockResolvedValueOnce([
        { id: '1', action: 'sale.create', entity_id: 'sale-1', actor_id: 'user-1', previous_hash: null, current_hash: log1Current, payload_hash: log1Payload },
        { id: '2', action: 'sale.update', entity_id: 'sale-1', actor_id: 'user-2', previous_hash: log1Current, current_hash: log2Current, payload_hash: log2Payload },
      ]);
      const result = await service.verifyChain();
      expect(result.valid).toBe(true);
      expect(result.checked).toBe(2);
    });

    test('previous_hash cassé → valid:false + firstBrokenId', async () => {
      const log1Payload = 'pH1';
      const log1Current = service.computeChainHash({
        previousHash: null,
        payloadHash: log1Payload,
        action: 'sale.create',
        entityId: 'sale-1',
        actorId: 'user-1',
      });
      dataSource.query = jest.fn().mockResolvedValueOnce([
        { id: '1', action: 'sale.create', entity_id: 'sale-1', actor_id: 'user-1', previous_hash: null, current_hash: log1Current, payload_hash: log1Payload },
        // log 2 : previous_hash forgé
        { id: '2', action: 'sale.update', entity_id: 'sale-1', actor_id: 'user-2', previous_hash: 'FORGED_PREV', current_hash: 'whatever', payload_hash: 'pH2' },
      ]);
      const result = await service.verifyChain();
      expect(result.valid).toBe(false);
      expect(result.firstBrokenId).toBe('2');
    });

    test('current_hash forgé → valid:false', async () => {
      const log1Payload = 'pH1';
      const log1Current = service.computeChainHash({
        previousHash: null,
        payloadHash: log1Payload,
        action: 'sale.create',
        entityId: 'sale-1',
        actorId: 'user-1',
      });
      dataSource.query = jest.fn().mockResolvedValueOnce([
        { id: '1', action: 'sale.create', entity_id: 'sale-1', actor_id: 'user-1', previous_hash: null, current_hash: log1Current, payload_hash: log1Payload },
        // log 2 : previous_hash correct, mais current_hash forgé
        { id: '2', action: 'sale.update', entity_id: 'sale-1', actor_id: 'user-2', previous_hash: log1Current, current_hash: 'FORGED_CURR', payload_hash: 'pH2' },
      ]);
      const result = await service.verifyChain();
      expect(result.valid).toBe(false);
      expect(result.firstBrokenId).toBe('2');
    });

    test('chaîne vide → valid:true', async () => {
      dataSource.query = jest.fn().mockResolvedValueOnce([]);
      const result = await service.verifyChain();
      expect(result.valid).toBe(true);
      expect(result.checked).toBe(0);
    });
  });
});
