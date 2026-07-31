/**
 * CryptoSignatureService (PHASE 5B — sprint hardening 2026-05-22)
 *
 * Signe cryptographiquement les décisions juridiques (assign, resubmit,
 * supervisor-publish) avec une clé Ed25519 plateforme. La signature peut être
 * vérifiée hors-ligne par un tribunal en utilisant la clé publique exposée
 * via `GET /api/legal/signatures/public-key`.
 *
 * Pourquoi Ed25519 plutôt que RSA-4096 :
 *  - Signatures fixes 64 bytes (RSA = 512 bytes)
 *  - Vérification beaucoup plus rapide
 *  - Cryptanalyse moderne, courbe sûre
 *  - Supporté nativement par Node crypto sans lib externe
 *
 * Configuration :
 *  - LEGAL_SIGNING_PRIVATE_KEY_PEM  : PEM PKCS8 Ed25519 (prod)
 *  - LEGAL_SIGNING_PUBLIC_KEY_PEM   : PEM SPKI  Ed25519 (prod)
 *
 * En dev (env absent) : keypair éphémère générée au boot avec WARNING.
 *  → Les signatures dev ne sont PAS reproductibles entre redémarrages,
 *    mais le workflow reste fonctionnel pour les tests/POC.
 *
 * Best-effort : si une signature échoue (clé manquante en prod), le service
 * log l'erreur et lève — mais l'appelant (LegalService) wrap dans try/catch
 * et ne casse jamais le workflow métier.
 */
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as crypto from 'crypto';
import { isProduction } from '../../../config/security.config';

export interface SignatureResult {
  /** Base64 de la signature Ed25519 (64 bytes → 88 char base64) */
  signature: string;
  /** SHA-256 hex du payload canonique (le hash qui a été signé) */
  payloadHash: string;
  /** Identifiant algo — toujours 'ed25519' pour cette phase */
  algorithm: 'ed25519';
  /** SHA-256 hex de la PEM publique (pour identifier la clé) */
  publicKeyFingerprint: string;
}

/**
 * Sérialisation JSON canonique (clés triées récursivement).
 * Réutilisée de versioning.service mais réécrite ici pour éviter le couplage
 * inverse (security ne doit pas dépendre de versioning).
 */
export function canonicalJsonStringify(obj: any): string {
  if (obj === null || obj === undefined) return JSON.stringify(obj);
  if (typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) {
    return '[' + obj.map((x) => canonicalJsonStringify(x)).join(',') + ']';
  }
  const keys = Object.keys(obj).sort();
  return (
    '{' +
    keys
      .map((k) => JSON.stringify(k) + ':' + canonicalJsonStringify(obj[k]))
      .join(',') +
    '}'
  );
}

@Injectable()
export class CryptoSignatureService implements OnModuleInit {
  private readonly logger = new Logger(CryptoSignatureService.name);

  private privateKey!: crypto.KeyObject;
  private publicKey!: crypto.KeyObject;
  private publicKeyPemCache!: string;
  private publicKeyFingerprintCache!: string;
  private ephemeral = false;

  onModuleInit(): void {
    this.loadOrGenerateKeys();
  }

  private loadOrGenerateKeys(): void {
    const privPem = process.env.LEGAL_SIGNING_PRIVATE_KEY_PEM?.trim();
    const pubPem = process.env.LEGAL_SIGNING_PUBLIC_KEY_PEM?.trim();

    if (privPem && pubPem) {
      try {
        this.privateKey = crypto.createPrivateKey({
          key: privPem,
          format: 'pem',
        });
        this.publicKey = crypto.createPublicKey({
          key: pubPem,
          format: 'pem',
        });
        if (this.privateKey.asymmetricKeyType !== 'ed25519') {
          throw new Error(
            `LEGAL_SIGNING_PRIVATE_KEY_PEM doit être Ed25519, reçu ${this.privateKey.asymmetricKeyType}`,
          );
        }
        if (this.publicKey.asymmetricKeyType !== 'ed25519') {
          throw new Error(
            `LEGAL_SIGNING_PUBLIC_KEY_PEM doit être Ed25519, reçu ${this.publicKey.asymmetricKeyType}`,
          );
        }
        this.cachePublicKeyMaterial();
        this.logger.log(
          `[5B] Keypair Ed25519 chargée depuis env. Fingerprint=${this.publicKeyFingerprintCache.slice(0, 16)}…`,
        );
        return;
      } catch (err: any) {
        // P0-10 : en production, une clé fournie mais invalide est FATALE
        // (pas de repli éphémère → sinon signatures non reproductibles).
        if (isProduction()) {
          this.logger.error(
            `[5B][P0-10][FATAL] Clé Ed25519 invalide en production : ${err.message}`,
          );
          throw new Error(`LEGAL_SIGNING_KEYS_INVALID: ${err.message}`);
        }
        this.logger.error(
          `[5B] Échec chargement clé env (dev) : ${err.message} — fallback éphémère`,
        );
      }
    } else if (isProduction()) {
      // P0-10 : clés absentes en production = FATAL. Refuser de démarrer plutôt
      // que de signer avec une clé éphémère perdue au prochain redémarrage
      // (signatures juridiques non vérifiables au tribunal).
      this.logger.error(
        '[5B][P0-10][FATAL] LEGAL_SIGNING_PRIVATE_KEY_PEM et LEGAL_SIGNING_PUBLIC_KEY_PEM sont REQUISES en production.',
      );
      throw new Error(
        'LEGAL_SIGNING_KEYS_MISSING: refus de démarrer sans clés Ed25519 persistantes en production.',
      );
    }

    // Dev uniquement (jamais atteint en production) : keypair éphémère.
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    this.privateKey = privateKey;
    this.publicKey = publicKey;
    this.ephemeral = true;
    this.cachePublicKeyMaterial();
    this.logger.warn(
      `[5B] ⚠ Keypair Ed25519 ÉPHÉMÈRE (dev) générée — set LEGAL_SIGNING_PRIVATE_KEY_PEM et LEGAL_SIGNING_PUBLIC_KEY_PEM en prod ! Fingerprint=${this.publicKeyFingerprintCache.slice(0, 16)}…`,
    );
  }

  private cachePublicKeyMaterial(): void {
    this.publicKeyPemCache = this.publicKey
      .export({ type: 'spki', format: 'pem' })
      .toString();
    this.publicKeyFingerprintCache = crypto
      .createHash('sha256')
      .update(this.publicKeyPemCache)
      .digest('hex');
  }

  /** Indique si la clé courante est éphémère (utile pour métriques) */
  isEphemeral(): boolean {
    return this.ephemeral;
  }

  /** PEM SPKI de la clé publique (à exposer via API) */
  getPublicKeyPem(): string {
    return this.publicKeyPemCache;
  }

  /** SHA-256 hex de la PEM publique (identifiant stable de la clé) */
  getPublicKeyFingerprint(): string {
    return this.publicKeyFingerprintCache;
  }

  /**
   * Calcule le hash SHA-256 du payload canonique (clés triées).
   * Exposé pour permettre à un vérificateur externe de recomputer le hash
   * sans avoir à signer.
   */
  computePayloadHash(payload: Record<string, any>): string {
    return crypto
      .createHash('sha256')
      .update(canonicalJsonStringify(payload), 'utf8')
      .digest('hex');
  }

  /**
   * Signe un payload (objet JSON arbitraire) avec la clé privée Ed25519.
   * Le canonical JSON est utilisé pour garantir que la signature est
   * reproductible quelle que soit la sérialisation utilisée par l'appelant.
   */
  sign(payload: Record<string, any>): SignatureResult {
    const canonical = canonicalJsonStringify(payload);
    const payloadHash = crypto
      .createHash('sha256')
      .update(canonical, 'utf8')
      .digest('hex');
    // Ed25519 : pas de hash intermédiaire — on signe le canonical directement.
    const signature = crypto
      .sign(null, Buffer.from(canonical, 'utf8'), this.privateKey)
      .toString('base64');
    return {
      signature,
      payloadHash,
      algorithm: 'ed25519',
      publicKeyFingerprint: this.publicKeyFingerprintCache,
    };
  }

  /**
   * Vérifie qu'une signature correspond bien à un payload et à la clé publique
   * plateforme courante.
   *
   * @param payload Le payload original (objet JSON, ré-sérialisé canoniquement)
   * @param signatureBase64 La signature base64
   * @param publicKeyPem (optionnel) Une autre PEM publique — utile pour
   *        vérifier une signature historique faite avec une clé tournée.
   */
  verify(
    payload: Record<string, any>,
    signatureBase64: string,
    publicKeyPem?: string,
  ): boolean {
    try {
      const canonical = canonicalJsonStringify(payload);
      const key = publicKeyPem
        ? crypto.createPublicKey({ key: publicKeyPem, format: 'pem' })
        : this.publicKey;
      return crypto.verify(
        null,
        Buffer.from(canonical, 'utf8'),
        key,
        Buffer.from(signatureBase64, 'base64'),
      );
    } catch (err: any) {
      this.logger.warn(`[5B] verify() échec : ${err.message}`);
      return false;
    }
  }
}
