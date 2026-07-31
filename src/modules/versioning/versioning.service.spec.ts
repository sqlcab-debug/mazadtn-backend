/**
 * Tests unitaires VersioningService (PHASE 3A — sprint hardening).
 *
 * Couvre :
 *  - canonicalJsonStringify : reproductibilité (clés triées)
 *  - sha256Hex : déterminisme
 *  - computePayloadHash : 2 payloads sémantiquement égaux donnent le même hash
 *  - computeChainHash : changement du previous_hash → current_hash différent
 *  - createSaleVersion : version_no incrémenté, previous_hash chaîné
 *  - verifySaleChain : détecte une altération
 */
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken, getDataSourceToken } from '@nestjs/typeorm';
import {
  VersioningService,
  canonicalJsonStringify,
  sha256Hex,
} from './versioning.service';
import { SaleVersion } from './entities/sale-version.entity';
import { LotVersion } from './entities/lot-version.entity';

describe('VersioningService — PHASE 3A', () => {
  describe('canonicalJsonStringify (helpers)', () => {
    test('trie les clés récursivement', () => {
      const a = { b: 1, a: { z: 1, y: 2 } };
      const b = { a: { y: 2, z: 1 }, b: 1 };
      expect(canonicalJsonStringify(a)).toBe(canonicalJsonStringify(b));
      expect(canonicalJsonStringify(a)).toBe('{"a":{"y":2,"z":1},"b":1}');
    });

    test('gère null/undefined/primitives', () => {
      expect(canonicalJsonStringify(null)).toBe('null');
      expect(canonicalJsonStringify(undefined)).toBe(undefined as any); // JSON.stringify(undefined) = undefined
      expect(canonicalJsonStringify(42)).toBe('42');
      expect(canonicalJsonStringify('x')).toBe('"x"');
    });

    test('arrays restent dans l\'ordre', () => {
      expect(canonicalJsonStringify([3, 1, 2])).toBe('[3,1,2]');
    });
  });

  describe('sha256Hex (helper)', () => {
    test('déterministe', () => {
      const a = sha256Hex('hello');
      const b = sha256Hex('hello');
      expect(a).toBe(b);
      expect(a).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    });

    test('64 chars hex', () => {
      expect(sha256Hex('x')).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  /* ─── Suite avec DI ─── */
  let service: VersioningService;
  let saleVersionRepo: any;
  let lotVersionRepo: any;
  let dataSource: any;

  beforeEach(async () => {
    saleVersionRepo = {
      create: jest.fn((data) => ({ ...data })),
    };
    lotVersionRepo = {
      create: jest.fn((data) => ({ ...data })),
    };
    dataSource = {
      transaction: jest.fn(async (fn) => fn({
        query: jest.fn(),
        save: jest.fn((Entity, row) => Promise.resolve({ id: 'v-uuid', ...row })),
      })),
      query: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VersioningService,
        { provide: getRepositoryToken(SaleVersion), useValue: saleVersionRepo },
        { provide: getRepositoryToken(LotVersion), useValue: lotVersionRepo },
        { provide: getDataSourceToken(), useValue: dataSource },
      ],
    }).compile();

    service = module.get<VersioningService>(VersioningService);
  });

  describe('computePayloadHash', () => {
    test('2 payloads sémantiquement égaux → même hash (clés inversées)', () => {
      const p1 = { title: 'A', status: 'pending', meta: { y: 1, x: 2 } };
      const p2 = { meta: { x: 2, y: 1 }, status: 'pending', title: 'A' };
      expect(service.computePayloadHash(p1)).toBe(service.computePayloadHash(p2));
    });

    test('payloads différents → hash différents', () => {
      expect(service.computePayloadHash({ a: 1 })).not.toBe(
        service.computePayloadHash({ a: 2 }),
      );
    });
  });

  describe('computeChainHash', () => {
    test('changement de previous_hash → current_hash change', () => {
      const args = {
        previousHash: null,
        payloadHash: 'abc',
        versionNo: 1,
        actorId: 'user-1',
        eventType: 'created',
      };
      const h1 = service.computeChainHash(args);
      const h2 = service.computeChainHash({ ...args, previousHash: 'xxx' });
      expect(h1).not.toBe(h2);
    });

    test('changement de payload_hash → current_hash change', () => {
      const args = {
        previousHash: 'prev',
        payloadHash: 'abc',
        versionNo: 2,
        actorId: 'user-1',
        eventType: 'updated',
      };
      const h1 = service.computeChainHash(args);
      const h2 = service.computeChainHash({ ...args, payloadHash: 'def' });
      expect(h1).not.toBe(h2);
    });

    test('même args → même current_hash (déterministe)', () => {
      const args = {
        previousHash: 'prev',
        payloadHash: 'abc',
        versionNo: 3,
        actorId: 'user-1',
        eventType: 'published',
      };
      expect(service.computeChainHash(args)).toBe(service.computeChainHash(args));
    });
  });

  describe('createSaleVersion', () => {
    test('version_no = 1 si pas de version précédente (previousHash null)', async () => {
      const fakeManager = {
        query: jest.fn().mockResolvedValueOnce([]), // pg_advisory_xact_lock
        save: jest.fn((Entity, row) => Promise.resolve({ id: 'v-uuid', ...row })),
      };
      // Second query() = SELECT version_no
      fakeManager.query
        .mockResolvedValueOnce([]) // advisory_xact_lock retour
        .mockResolvedValueOnce([]); // SELECT last version → vide
      dataSource.transaction = jest.fn(async (fn) => fn(fakeManager));

      const result = await service.createSaleVersion({
        entityId: '11111111-1111-1111-1111-111111111111',
        payload: { title: 'Test' },
        eventType: 'created',
        actor: { id: 'user-1', role: 'admin' },
      });

      expect(result.versionNo).toBe(1);
      expect(result.previousHash).toBeNull();
      expect(result.currentHash).toMatch(/^[a-f0-9]{64}$/);
      expect(result.payloadHash).toBe(service.computePayloadHash({ title: 'Test' }));
    });

    test('version_no incrémenté + previousHash = ancien currentHash', async () => {
      const previousCurrentHash = 'a'.repeat(64);
      const fakeManager = {
        query: jest.fn(),
        save: jest.fn((Entity, row) => Promise.resolve({ id: 'v-uuid', ...row })),
      };
      fakeManager.query
        .mockResolvedValueOnce([]) // pg_advisory_xact_lock
        .mockResolvedValueOnce([{ version_no: 5, current_hash: previousCurrentHash }]);
      dataSource.transaction = jest.fn(async (fn) => fn(fakeManager));

      const result = await service.createSaleVersion({
        entityId: '11111111-1111-1111-1111-111111111111',
        payload: { title: 'v6' },
        eventType: 'updated',
        actor: { id: 'user-2', role: 'supervisor' },
        reason: 'Modif test',
      });

      expect(result.versionNo).toBe(6);
      expect(result.previousHash).toBe(previousCurrentHash);
      expect(result.reason).toBe('Modif test');
    });

    test('ConflictException si unique_violation (race)', async () => {
      const fakeManager = {
        query: jest.fn(),
        save: jest.fn(() => {
          const err: any = new Error('duplicate key violates uniq_sale_versions_entity_version');
          err.code = '23505';
          throw err;
        }),
      };
      fakeManager.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      dataSource.transaction = jest.fn(async (fn) => fn(fakeManager));

      await expect(
        service.createSaleVersion({
          entityId: '11111111-1111-1111-1111-111111111111',
          payload: { x: 1 },
          eventType: 'updated',
        }),
      ).rejects.toThrow(/version concurrente/i);
    });
  });

  describe('verifySaleChain', () => {
    test('chaîne intacte → valid:true', async () => {
      // On fabrique 3 versions cohérentes
      const v1Payload = 'h1payload';
      const v1Current = service.computeChainHash({
        previousHash: null,
        payloadHash: v1Payload,
        versionNo: 1,
        actorId: 'a1',
        eventType: 'created',
      });
      const v2Payload = 'h2payload';
      const v2Current = service.computeChainHash({
        previousHash: v1Current,
        payloadHash: v2Payload,
        versionNo: 2,
        actorId: 'a2',
        eventType: 'updated',
      });
      dataSource.query = jest.fn().mockResolvedValueOnce([
        { version_no: 1, previous_hash: null, current_hash: v1Current, payload_hash: v1Payload, actor_id: 'a1', event_type: 'created' },
        { version_no: 2, previous_hash: v1Current, current_hash: v2Current, payload_hash: v2Payload, actor_id: 'a2', event_type: 'updated' },
      ]);

      const result = await service.verifySaleChain('sale-1');
      expect(result.valid).toBe(true);
      expect(result.versions).toBe(2);
    });

    test('chaîne cassée (previous_hash ne correspond pas) → valid:false', async () => {
      // v1 doit être COHÉRENT pour pouvoir tester la cassure en v2.
      // Sinon firstBrokenVersion sera 1 (v1 elle-même incohérente).
      const v1Current = service.computeChainHash({
        previousHash: null, payloadHash: 'p1', versionNo: 1, actorId: 'a', eventType: 'created',
      });
      dataSource.query = jest.fn().mockResolvedValueOnce([
        { version_no: 1, previous_hash: null, current_hash: v1Current, payload_hash: 'p1', actor_id: 'a', event_type: 'created' },
        // v2 forge previous_hash = 'WRONG' au lieu de v1Current → chaîne cassée
        { version_no: 2, previous_hash: 'WRONG_PREVIOUS', current_hash: 'bbbb', payload_hash: 'p2', actor_id: 'a', event_type: 'updated' },
      ]);
      const result = await service.verifySaleChain('sale-2');
      expect(result.valid).toBe(false);
      expect(result.firstBrokenVersion).toBe(2);
    });

    test('current_hash forgé → valid:false', async () => {
      const v1Current = service.computeChainHash({
        previousHash: null, payloadHash: 'p1', versionNo: 1, actorId: 'a', eventType: 'created',
      });
      dataSource.query = jest.fn().mockResolvedValueOnce([
        { version_no: 1, previous_hash: null, current_hash: v1Current, payload_hash: 'p1', actor_id: 'a', event_type: 'created' },
        { version_no: 2, previous_hash: v1Current, current_hash: 'FORGED_HASH_xxxx', payload_hash: 'p2', actor_id: 'a', event_type: 'updated' },
      ]);
      const result = await service.verifySaleChain('sale-3');
      expect(result.valid).toBe(false);
      expect(result.firstBrokenVersion).toBe(2);
    });

    test('0 versions → valid:true (cas vente sans version)', async () => {
      dataSource.query = jest.fn().mockResolvedValueOnce([]);
      const result = await service.verifySaleChain('sale-empty');
      expect(result.valid).toBe(true);
      expect(result.versions).toBe(0);
    });
  });
});
