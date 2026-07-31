/**
 * P0-11 — Hash chain integrity (LegalProofChainService).
 *
 * Vérifie : formule déterministe (genesis + chaînage), détection d'altération
 * et de réordonnancement, et le fail-hard (V2) qui remplace l'ancien fallback
 * silencieux. Service testé en isolation avec un repo mocké.
 */
import * as crypto from 'crypto';
import { LegalProofChainService } from '../../src/modules/legal-documents/services/legal-proof-chain.service';

function sha256(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function makeService(repo: any): LegalProofChainService {
  return new LegalProofChainService(repo as any);
}

describe('P0-11 — LegalProofChainService', () => {
  describe('computeChainHashes', () => {
    it('genesis: previousHash null, currentHash = SHA256(genesis|canon)', async () => {
      const repo = { findOne: jest.fn().mockResolvedValue(null), find: jest.fn() };
      const svc = makeService(repo);
      const r = await svc.computeChainHashes('sale-1', { a: 1 });
      expect(r.previousHash).toBeNull();
      expect(r.currentHash).toBe(sha256('genesis|{"a":1}'));
    });

    it('chained: previousHash = tip, currentHash = SHA256(prev|canon)', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue({ currentHash: 'PREVHASH' }),
        find: jest.fn(),
      };
      const svc = makeService(repo);
      const r = await svc.computeChainHashes('sale-1', { b: 2 });
      expect(r.previousHash).toBe('PREVHASH');
      expect(r.currentHash).toBe(sha256('PREVHASH|{"b":2}'));
    });

    it('is deterministic (same input → same hash)', async () => {
      const repo = { findOne: jest.fn().mockResolvedValue(null), find: jest.fn() };
      const svc = makeService(repo);
      const a = await svc.computeChainHashes('sale-1', { x: 'y', n: 3 });
      const b = await svc.computeChainHashes('sale-1', { n: 3, x: 'y' }); // ordre différent
      expect(a.currentHash).toBe(b.currentHash); // canonicalJson trie les clés
    });

    it('V2 — fail-hard: rejette au lieu du fallback silencieux', async () => {
      const repo = {
        findOne: jest.fn().mockRejectedValue(new Error('db down')),
        find: jest.fn(),
      };
      const svc = makeService(repo);
      await expect(svc.computeChainHashes('sale-1', { a: 1 })).rejects.toThrow(
        /LEGAL_CHAIN_COMPUTE_FAILED/,
      );
    });
  });

  describe('verifySaleChain', () => {
    const h1 = sha256('genesis|{"a":1}');
    const h2 = sha256(h1 + '|{"b":2}');
    const validDocs = [
      { id: 'd1', documentNumber: 'PV1', previousHash: null, currentHash: h1, immutableSnapshot: { a: 1 } },
      { id: 'd2', documentNumber: 'PV2', previousHash: h1, currentHash: h2, immutableSnapshot: { b: 2 } },
    ];

    it('valid chain → valid:true', async () => {
      const repo = { find: jest.fn().mockResolvedValue(validDocs), findOne: jest.fn() };
      const res = await makeService(repo).verifySaleChain('sale-1');
      expect(res.valid).toBe(true);
      expect(res.documentsChecked).toBe(2);
    });

    it('empty chain → valid:true (0 checked)', async () => {
      const repo = { find: jest.fn().mockResolvedValue([]), findOne: jest.fn() };
      const res = await makeService(repo).verifySaleChain('sale-x');
      expect(res.valid).toBe(true);
      expect(res.documentsChecked).toBe(0);
    });

    it('tampered currentHash → valid:false', async () => {
      const tampered = [
        validDocs[0],
        { ...validDocs[1], currentHash: 'DEADBEEF'.repeat(8) },
      ];
      const repo = { find: jest.fn().mockResolvedValue(tampered), findOne: jest.fn() };
      const res = await makeService(repo).verifySaleChain('sale-1');
      expect(res.valid).toBe(false);
      expect(res.firstBrokenAt).toBe('d2');
    });

    it('broken linkage (reordering) → valid:false', async () => {
      const broken = [
        validDocs[0],
        { ...validDocs[1], previousHash: 'WRONGLINK' },
      ];
      const repo = { find: jest.fn().mockResolvedValue(broken), findOne: jest.fn() };
      const res = await makeService(repo).verifySaleChain('sale-1');
      expect(res.valid).toBe(false);
      expect(res.firstBrokenAt).toBe('d2');
    });
  });
});
