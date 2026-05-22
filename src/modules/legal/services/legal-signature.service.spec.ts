/**
 * Tests LegalSignatureService (PHASE 5B)
 *
 * Couvre :
 *  - signResource() persiste avec les bons champs
 *  - verifyById() détecte une altération du payload_canonical
 *  - verifyById() détecte une signature corrompue
 *  - verifyById() détecte une rotation de clé (fingerprint mismatch)
 *  - listForSale / listForResource / getById
 */
import { NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { CryptoSignatureService } from '../../security/services/crypto-signature.service';
import { LegalSignatureService } from './legal-signature.service';

function genTestKeypair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return {
    privatePem: privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString(),
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

describe('LegalSignatureService (Phase 5B)', () => {
  let cryptoSvc: CryptoSignatureService;
  let repo: any;
  let svc: LegalSignatureService;
  let saved: any[]; // accumulateur in-memory pour simuler le repo

  const origEnvPriv = process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM;
  const origEnvPub = process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM;
  let keys: { privatePem: string; publicPem: string };

  beforeAll(() => {
    keys = genTestKeypair();
  });

  beforeEach(() => {
    process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = keys.privatePem;
    process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = keys.publicPem;

    cryptoSvc = new CryptoSignatureService();
    cryptoSvc.onModuleInit();

    saved = [];
    repo = {
      create: jest.fn((data) => ({ id: 'sig-' + (saved.length + 1), signedAt: new Date(), ...data })),
      save: jest.fn(async (row) => { saved.push(row); return row; }),
      find: jest.fn(async (opts: any) => {
        return saved.filter((r) => {
          for (const [k, v] of Object.entries(opts.where)) {
            if (r[k] !== v) return false;
          }
          return true;
        });
      }),
      findOne: jest.fn(async (opts: any) => {
        return saved.find((r) => r.id === opts.where.id) || null;
      }),
    };
    svc = new LegalSignatureService(repo as any, cryptoSvc);
  });

  afterAll(() => {
    if (origEnvPriv === undefined) delete process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM;
    else process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = origEnvPriv;
    if (origEnvPub === undefined) delete process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM;
    else process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = origEnvPub;
  });

  const payload = {
    action: 'supervisor_publish',
    saleId: '11111111-1111-1111-1111-111111111111',
    actorId: 'admin-1',
    publishedAt: '2026-05-22T17:00:00.000Z',
    publishedSaleVersionNo: 3,
  };

  describe('signResource()', () => {
    it('crée une LegalSignature avec tous les champs requis', async () => {
      const sig = await svc.signResource({
        resourceType: 'sale_publication',
        resourceId: 'review-1',
        saleId: payload.saleId,
        payload,
        actor: { id: 'admin-1', role: 'supervisor' },
        metadata: { workflow: 'legal_supervisor_publish' },
      });

      expect(repo.save).toHaveBeenCalledTimes(1);
      expect(sig.resourceType).toBe('sale_publication');
      expect(sig.resourceId).toBe('review-1');
      expect(sig.saleId).toBe(payload.saleId);
      expect(sig.signedByUserId).toBe('admin-1');
      expect(sig.signedByRole).toBe('supervisor');
      expect(sig.payloadCanonical).toEqual(payload);
      expect(sig.payloadHash).toMatch(/^[a-f0-9]{64}$/);
      expect(sig.signature).toMatch(/^[A-Za-z0-9+/=]+$/);
      expect(sig.algorithm).toBe('ed25519');
      expect(sig.publicKeyFingerprint).toBe(cryptoSvc.getPublicKeyFingerprint());
      expect(sig.metadata).toEqual({ workflow: 'legal_supervisor_publish' });
    });

    it('actor.sub est utilisé si actor.id est absent', async () => {
      const sig = await svc.signResource({
        resourceType: 'bailiff_assignment',
        resourceId: 'review-2',
        saleId: payload.saleId,
        payload,
        actor: { sub: 'admin-fallback', role: 'admin' },
      });
      expect(sig.signedByUserId).toBe('admin-fallback');
    });

    it('actor null → signedByUserId null (anonyme système)', async () => {
      const sig = await svc.signResource({
        resourceType: 'legal_decision',
        resourceId: 'review-3',
        payload,
      });
      expect(sig.signedByUserId).toBeNull();
      expect(sig.signedByRole).toBeNull();
    });

    it('saleId null pour les ressources non-vente', async () => {
      const sig = await svc.signResource({
        resourceType: 'legal_decision',
        resourceId: 'review-4',
        payload,
      });
      expect(sig.saleId).toBeNull();
    });
  });

  describe('listForSale / listForResource / getById', () => {
    it('listForSale retourne uniquement les signatures de la vente', async () => {
      await svc.signResource({
        resourceType: 'sale_publication',
        resourceId: 'r1',
        saleId: 'sale-a',
        payload: { foo: 1 },
      });
      await svc.signResource({
        resourceType: 'bailiff_assignment',
        resourceId: 'r2',
        saleId: 'sale-b',
        payload: { bar: 2 },
      });
      const result = await svc.listForSale('sale-a');
      expect(result).toHaveLength(1);
      expect(result[0].resourceId).toBe('r1');
    });

    it('listForResource filtre par type ET id', async () => {
      await svc.signResource({
        resourceType: 'sale_publication',
        resourceId: 'r1',
        saleId: 'sale-a',
        payload: { foo: 1 },
      });
      await svc.signResource({
        resourceType: 'bailiff_assignment',
        resourceId: 'r1',
        saleId: 'sale-a',
        payload: { bar: 2 },
      });
      const result = await svc.listForResource('sale_publication', 'r1');
      expect(result).toHaveLength(1);
      expect(result[0].resourceType).toBe('sale_publication');
    });

    it('getById lève NotFoundException si introuvable', async () => {
      await expect(svc.getById('does-not-exist')).rejects.toThrow(NotFoundException);
    });
  });

  describe('verifyById()', () => {
    it('retourne valid=true pour une signature intacte', async () => {
      const sig = await svc.signResource({
        resourceType: 'sale_publication',
        resourceId: 'review-1',
        saleId: payload.saleId,
        payload,
        actor: { id: 'admin-1', role: 'supervisor' },
      });
      const result = await svc.verifyById(sig.id);
      expect(result.valid).toBe(true);
      expect(result.reason).toBeUndefined();
      expect(result.payloadHash).toBe(sig.payloadHash);
    });

    it('détecte un payload_canonical altéré (hash recomputed mismatch)', async () => {
      const sig = await svc.signResource({
        resourceType: 'sale_publication',
        resourceId: 'review-1',
        saleId: payload.saleId,
        payload,
      });
      // Falsifie le payload stocké en DB (simulation d'attaque)
      sig.payloadCanonical = { ...payload, actorId: 'hacker' };
      const result = await svc.verifyById(sig.id);
      expect(result.valid).toBe(false);
      expect(result.reason).toMatch(/Payload tampered/);
    });

    it('détecte une signature corrompue', async () => {
      const sig = await svc.signResource({
        resourceType: 'sale_publication',
        resourceId: 'review-1',
        saleId: payload.saleId,
        payload,
      });
      // Corrompt la signature stockée
      const buf = Buffer.from(sig.signature, 'base64');
      buf[0] = buf[0] ^ 0xff;
      sig.signature = buf.toString('base64');
      const result = await svc.verifyById(sig.id);
      expect(result.valid).toBe(false);
      expect(result.reason).toMatch(/Signature invalide/);
    });

    it('flag clairement une rotation de clé (fingerprint mismatch)', async () => {
      const sig = await svc.signResource({
        resourceType: 'sale_publication',
        resourceId: 'review-1',
        saleId: payload.saleId,
        payload,
      });
      // Simule une rotation : nouvelle keypair sur l'instance crypto
      const newKeys = genTestKeypair();
      process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = newKeys.privatePem;
      process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = newKeys.publicPem;
      const rotatedCrypto = new CryptoSignatureService();
      rotatedCrypto.onModuleInit();
      const rotatedSvc = new LegalSignatureService(repo as any, rotatedCrypto);
      const result = await rotatedSvc.verifyById(sig.id);
      expect(result.valid).toBe(false);
      expect(result.reason).toMatch(/rotation/);
    });
  });
});
