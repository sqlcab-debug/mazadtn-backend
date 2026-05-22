/**
 * Tests CryptoSignatureService (PHASE 5B)
 *
 * Couvre :
 *  - Boot avec env (clé chargée) vs sans env (éphémère)
 *  - sign/verify roundtrip
 *  - Tampered payload → verify échoue
 *  - Tampered signature → verify échoue
 *  - Canonical JSON : sérialisation stable (ordre clés)
 *  - Fingerprint stable pour même clé
 *  - getPublicKeyPem retourne SPKI
 *  - Vérification avec clé externe (rotation simulée)
 */
import * as crypto from 'crypto';
import {
  CryptoSignatureService,
  canonicalJsonStringify,
} from './crypto-signature.service';

function genTestKeypair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return {
    privatePem: privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString(),
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

describe('CryptoSignatureService (Phase 5B)', () => {
  let svc: CryptoSignatureService;
  let keys: { privatePem: string; publicPem: string };
  const origEnvPriv = process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM;
  const origEnvPub = process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM;

  beforeAll(() => {
    keys = genTestKeypair();
  });

  beforeEach(() => {
    process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = keys.privatePem;
    process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = keys.publicPem;
    svc = new CryptoSignatureService();
    svc.onModuleInit();
  });

  afterAll(() => {
    if (origEnvPriv === undefined) delete process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM;
    else process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = origEnvPriv;
    if (origEnvPub === undefined) delete process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM;
    else process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = origEnvPub;
  });

  describe('canonicalJsonStringify', () => {
    it('sérialise les clés dans le même ordre quel que soit l\'ordre d\'insertion', () => {
      const a = canonicalJsonStringify({ b: 1, a: 2, c: 3 });
      const b = canonicalJsonStringify({ c: 3, a: 2, b: 1 });
      expect(a).toBe(b);
      expect(a).toBe('{"a":2,"b":1,"c":3}');
    });

    it('gère les objets imbriqués récursivement', () => {
      const obj = { x: { z: 1, y: { b: 2, a: 1 } } };
      expect(canonicalJsonStringify(obj)).toBe('{"x":{"y":{"a":1,"b":2},"z":1}}');
    });

    it('gère les tableaux (ordre préservé)', () => {
      expect(canonicalJsonStringify([3, 1, 2])).toBe('[3,1,2]');
    });

    it('gère null/undefined', () => {
      expect(canonicalJsonStringify(null)).toBe('null');
      expect(canonicalJsonStringify(undefined)).toBe(undefined as any);
    });
  });

  describe('init', () => {
    it('charge la keypair depuis env quand présente (non éphémère)', () => {
      expect(svc.isEphemeral()).toBe(false);
    });

    it('génère une keypair éphémère si env absent', () => {
      delete process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM;
      delete process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM;
      const ephSvc = new CryptoSignatureService();
      ephSvc.onModuleInit();
      expect(ephSvc.isEphemeral()).toBe(true);
      expect(ephSvc.getPublicKeyPem()).toContain('BEGIN PUBLIC KEY');
    });

    it('expose la PEM publique au format SPKI', () => {
      const pem = svc.getPublicKeyPem();
      expect(pem).toContain('-----BEGIN PUBLIC KEY-----');
      expect(pem).toContain('-----END PUBLIC KEY-----');
    });

    it('expose un fingerprint SHA-256 hex stable', () => {
      const fp1 = svc.getPublicKeyFingerprint();
      const fp2 = svc.getPublicKeyFingerprint();
      expect(fp1).toBe(fp2);
      expect(fp1).toMatch(/^[a-f0-9]{64}$/);
    });

    it('rejette une clé non Ed25519 et tombe en éphémère', () => {
      const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = rsa.privateKey
        .export({ type: 'pkcs8', format: 'pem' })
        .toString();
      process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = rsa.publicKey
        .export({ type: 'spki', format: 'pem' })
        .toString();
      const s = new CryptoSignatureService();
      s.onModuleInit();
      expect(s.isEphemeral()).toBe(true);
    });
  });

  describe('sign + verify', () => {
    const payload = {
      action: 'supervisor_publish',
      saleId: '11111111-1111-1111-1111-111111111111',
      actorId: 'admin-1',
      publishedAt: '2026-05-22T17:00:00.000Z',
    };

    it('produit une signature base64 + hash payload + algo ed25519', () => {
      const r = svc.sign(payload);
      expect(r.signature).toMatch(/^[A-Za-z0-9+/=]+$/);
      expect(r.payloadHash).toMatch(/^[a-f0-9]{64}$/);
      expect(r.algorithm).toBe('ed25519');
      expect(r.publicKeyFingerprint).toBe(svc.getPublicKeyFingerprint());
    });

    it('verify() retourne true pour le même payload + signature', () => {
      const r = svc.sign(payload);
      expect(svc.verify(payload, r.signature)).toBe(true);
    });

    it('verify() retourne false si le payload est altéré', () => {
      const r = svc.sign(payload);
      const tampered = { ...payload, actorId: 'hacker' };
      expect(svc.verify(tampered, r.signature)).toBe(false);
    });

    it('verify() retourne false si la signature est altérée', () => {
      const r = svc.sign(payload);
      const tampered = Buffer.from(r.signature, 'base64');
      tampered[0] = tampered[0] ^ 0xff;
      expect(svc.verify(payload, tampered.toString('base64'))).toBe(false);
    });

    it('sign() est déterministe pour le même payload (Ed25519)', () => {
      const r1 = svc.sign(payload);
      const r2 = svc.sign(payload);
      // Ed25519 est déterministe : même payload + même clé → même signature
      expect(r1.signature).toBe(r2.signature);
      expect(r1.payloadHash).toBe(r2.payloadHash);
    });

    it('verify() utilise une PEM publique externe (rotation)', () => {
      const r = svc.sign(payload);
      const pubPem = svc.getPublicKeyPem();
      // Re-instancie avec une autre keypair → la signature courante est
      // invalide MAIS reste vérifiable si on fournit l'ancienne pub
      delete process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM;
      delete process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM;
      const rotated = new CryptoSignatureService();
      rotated.onModuleInit();
      expect(rotated.verify(payload, r.signature)).toBe(false); // clé courante différente
      expect(rotated.verify(payload, r.signature, pubPem)).toBe(true); // avec l'ancienne pub
    });

    it('computePayloadHash() correspond au hash dans sign()', () => {
      const r = svc.sign(payload);
      expect(svc.computePayloadHash(payload)).toBe(r.payloadHash);
    });

    it('le hash est insensible à l\'ordre des clés', () => {
      const h1 = svc.computePayloadHash({ a: 1, b: 2 });
      const h2 = svc.computePayloadHash({ b: 2, a: 1 });
      expect(h1).toBe(h2);
    });
  });
});
