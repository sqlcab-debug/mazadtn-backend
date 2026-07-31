/**
 * P0-10 — Ed25519 signature integrity.
 *
 * Vérifie : fail-fast en production si les clés sont absentes/invalides,
 * conservation/reproductibilité des signatures (clés persistantes), support de
 * vérification par clé historique (rotation), et roundtrip sign/verify.
 */
import * as crypto from 'crypto';
import { CryptoSignatureService } from '../../src/modules/security/services/crypto-signature.service';

const SAVED = { ...process.env };

function genKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKey, privateKey };
}

function clearKeyEnv() {
  delete process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM;
  delete process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM;
}

describe('P0-10 — CryptoSignatureService', () => {
  afterEach(() => {
    process.env = { ...SAVED };
  });

  describe('development (no keys)', () => {
    it('generates an ephemeral key and signs/verifies', () => {
      process.env.NODE_ENV = 'development';
      clearKeyEnv();
      const svc = new CryptoSignatureService();
      svc.onModuleInit();
      expect(svc.isEphemeral()).toBe(true);
      const sig = svc.sign({ a: 1, b: 'x' });
      expect(svc.verify({ a: 1, b: 'x' }, sig.signature)).toBe(true);
      expect(svc.verify({ a: 2, b: 'x' }, sig.signature)).toBe(false); // tamper
    });
  });

  describe('persistent keys (conservation des signatures)', () => {
    it('signatures are reproducible across instances (same keys)', () => {
      process.env.NODE_ENV = 'development';
      const kp = genKeypair();
      process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = kp.privateKey;
      process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = kp.publicKey;

      const s1 = new CryptoSignatureService();
      s1.onModuleInit();
      const s2 = new CryptoSignatureService();
      s2.onModuleInit();

      expect(s1.isEphemeral()).toBe(false);
      const sig = s1.sign({ doc: 'PV-1', n: 3 });
      // Une autre instance (= un redémarrage) vérifie la même signature.
      expect(s2.verify({ doc: 'PV-1', n: 3 }, sig.signature)).toBe(true);
      // Ed25519 est déterministe : même clé + payload → même signature.
      expect(s1.sign({ doc: 'PV-1', n: 3 }).signature).toBe(sig.signature);
      // Le fingerprint de la clé est stable.
      expect(s1.getPublicKeyFingerprint()).toBe(s2.getPublicKeyFingerprint());
    });

    it('verifies a historical signature with an explicit public key (rotation)', () => {
      process.env.NODE_ENV = 'development';
      const kpA = genKeypair();
      process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = kpA.privateKey;
      process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = kpA.publicKey;
      const svc = new CryptoSignatureService();
      svc.onModuleInit();

      const sig = svc.sign({ x: 1 });
      expect(svc.verify({ x: 1 }, sig.signature, kpA.publicKey)).toBe(true);

      const kpB = genKeypair();
      expect(svc.verify({ x: 1 }, sig.signature, kpB.publicKey)).toBe(false);
    });
  });

  describe('production fail-fast (P0-10)', () => {
    it('throws when keys are MISSING in production', () => {
      process.env.NODE_ENV = 'production';
      clearKeyEnv();
      const svc = new CryptoSignatureService();
      expect(() => svc.onModuleInit()).toThrow(/LEGAL_SIGNING_KEYS_MISSING/);
    });

    it('throws when keys are INVALID in production', () => {
      process.env.NODE_ENV = 'production';
      process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = 'not-a-pem';
      process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = 'not-a-pem';
      const svc = new CryptoSignatureService();
      expect(() => svc.onModuleInit()).toThrow(/LEGAL_SIGNING_KEYS_INVALID/);
    });

    it('does NOT generate an ephemeral key in production', () => {
      process.env.NODE_ENV = 'production';
      clearKeyEnv();
      const svc = new CryptoSignatureService();
      let threw = false;
      try {
        svc.onModuleInit();
      } catch {
        threw = true;
      }
      expect(threw).toBe(true);
      expect(svc.isEphemeral()).toBe(false); // jamais passé en mode éphémère
    });

    it('loads valid persistent keys in production without throwing', () => {
      process.env.NODE_ENV = 'production';
      const kp = genKeypair();
      process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM = kp.privateKey;
      process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM = kp.publicKey;
      const svc = new CryptoSignatureService();
      expect(() => svc.onModuleInit()).not.toThrow();
      expect(svc.isEphemeral()).toBe(false);
    });
  });
});
