/**
 * MfaService — Time-based One-Time Password (TOTP) multi-factor authentication.
 *
 * Dependencies:
 *   speakeasy  — TOTP generation/verification  (install: npm i speakeasy @types/speakeasy)
 *   qrcode     — QR code generation            (install: npm i qrcode @types/qrcode)
 *
 * If speakeasy is not available, fall back to otplib:
 *   npm i otplib
 *
 * Secret storage:
 *   Secrets are AES-256-GCM encrypted before being stored in the DB.
 *   Set MFA_ENCRYPTION_KEY (32-byte hex string) in your .env file.
 *   Generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 *
 * Backup codes:
 *   10 single-use 8-character alphanumeric codes are generated on MFA setup.
 *   Each code is bcrypt-hashed (rounds=12) before storage.
 */
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { MfaSecret } from '../entities/mfa-secret.entity';

// ---------------------------------------------------------------------------
// Try to import speakeasy; fall back to otplib if not available
// ---------------------------------------------------------------------------
let speakeasy: any;
let otplib: any;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  speakeasy = require('speakeasy');
} catch {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    otplib = require('otplib');
  } catch {
    // Neither library found — MFA will throw at runtime
  }
}

let QRCode: any;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  QRCode = require('qrcode');
} catch {
  // qrcode not available — QR code generation will be skipped
}

// ---------------------------------------------------------------------------
// AES-256-GCM helpers for secret encryption
// ---------------------------------------------------------------------------
const ENCRYPTION_ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // GCM standard
const BCRYPT_ROUNDS = 12;
const BACKUP_CODE_COUNT = 10;
const BACKUP_CODE_LENGTH = 8;

/** SPRINT 4.6 — clé MFA valide = 64 caractères hexadécimaux (32 octets). */
export function isValidMfaEncryptionKey(keyHex?: string | null): boolean {
  return !!keyHex && /^[0-9a-fA-F]{64}$/.test(keyHex);
}

function getEncryptionKey(): Buffer {
  const keyHex = process.env.MFA_ENCRYPTION_KEY || '';
  if (isValidMfaEncryptionKey(keyHex)) {
    return Buffer.from(keyHex, 'hex');
  }

  // SPRINT 4.6 — durcissement : clé absente/invalide.
  const isProd = ['production', 'prod'].includes(process.env.NODE_ENV || 'development');
  const strict = process.env.MFA_ENCRYPTION_STRICT === 'true';

  if (isProd && strict) {
    // Fail-fast : on refuse d'utiliser une clé dérivée publique en prod stricte.
    throw new Error(
      '[Security][MFA] MFA_ENCRYPTION_KEY absente ou invalide (64 hex requis) — ' +
        'démarrage/chiffrement refusé car MFA_ENCRYPTION_STRICT=true.',
    );
  }
  if (isProd) {
    // eslint-disable-next-line no-console
    console.error(
      '[Security][MFA][CRITICAL] MFA_ENCRYPTION_KEY absente/invalide en PRODUCTION — ' +
        'les secrets TOTP seraient chiffrés avec une clé DÉRIVÉE PUBLIQUE. ' +
        'Définir MFA_ENCRYPTION_KEY (64 hex) puis MFA_ENCRYPTION_STRICT=true.',
    );
  }
  // DEV uniquement : clé déterministe de repli (jamais en prod).
  const fallback = 'mazadtn_mfa_dev_key_change_me_in_production_env_var!!';
  return Buffer.from(
    crypto.createHash('sha256').update(fallback).digest('hex'),
    'hex',
  );
}

function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    iv: iv.toString('hex'),
    data: encrypted.toString('hex'),
    tag: authTag.toString('hex'),
  });
}

function decryptSecret(ciphertext: string): string {
  const key = getEncryptionKey();
  const { iv, data, tag } = JSON.parse(ciphertext);
  const decipher = crypto.createDecipheriv(
    ENCRYPTION_ALGORITHM,
    key,
    Buffer.from(iv, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(data, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

// ---------------------------------------------------------------------------
// TOTP helpers — works with either speakeasy or otplib
// ---------------------------------------------------------------------------
function generateTotpSecret(): { base32: string; otpauthUrl: string; label: string } {
  if (speakeasy) {
    const secret = speakeasy.generateSecret({ length: 20 });
    return { base32: secret.base32, otpauthUrl: secret.otpauth_url || '', label: '' };
  }
  if (otplib) {
    const base32 = otplib.authenticator.generateSecret();
    return { base32, otpauthUrl: '', label: '' };
  }
  throw new Error(
    'No TOTP library available. Run: npm i speakeasy @types/speakeasy',
  );
}

function verifyTotpToken(base32Secret: string, token: string): boolean {
  if (speakeasy) {
    return speakeasy.totp.verify({
      secret: base32Secret,
      encoding: 'base32',
      token,
      window: 1, // Allow 1 step (30s) clock drift
    });
  }
  if (otplib) {
    try {
      return otplib.authenticator.verify({ token, secret: base32Secret });
    } catch {
      return false;
    }
  }
  throw new Error('No TOTP library available');
}

function buildOtpAuthUrl(base32: string, email: string): string {
  const issuer = encodeURIComponent('MazadTN');
  const account = encodeURIComponent(email);
  return `otpauth://totp/${issuer}:${account}?secret=${base32}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

async function generateQrCodeDataUrl(otpauthUrl: string): Promise<string> {
  if (!QRCode) {
    // Return the raw URL so the client can generate its own QR code
    return otpauthUrl;
  }
  return QRCode.toDataURL(otpauthUrl);
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------
@Injectable()
export class MfaService {
  private readonly logger = new Logger(MfaService.name);

  constructor(
    @InjectRepository(MfaSecret)
    private readonly mfaRepo: Repository<MfaSecret>,
  ) {}

  /**
   * Generate a new TOTP secret for the user.
   * Stores it in DB (not yet enabled — user must verify first).
   * Returns the QR code data URL and plain backup codes for one-time display.
   */
  async generateSecret(
    userId: string,
    email: string,
  ): Promise<{ secret: string; qrCode: string; backupCodes: string[] }> {
    const { base32 } = generateTotpSecret();
    const otpauthUrl = buildOtpAuthUrl(base32, email);
    const qrCode = await generateQrCodeDataUrl(otpauthUrl);

    // Generate backup codes (plain — show to user once, then hash)
    const plainCodes = this.generateBackupCodes();
    const hashedCodes = await Promise.all(
      plainCodes.map((code) => bcrypt.hash(code, BCRYPT_ROUNDS)),
    );

    // Upsert MFA record (overwrite if setup was previously initiated)
    let record = await this.mfaRepo.findOne({ where: { userId } });
    if (!record) {
      record = this.mfaRepo.create({ userId });
    }
    record.secret = encryptSecret(base32);
    record.isEnabled = false;
    record.backupCodes = hashedCodes;

    await this.mfaRepo.save(record);

    this.logger.log(`MFA secret generated for user [${userId}]`);

    return { secret: base32, qrCode, backupCodes: plainCodes };
  }

  /**
   * Verify a TOTP token against the stored (decrypted) secret.
   * Does NOT enable MFA — use enableMfa() for that.
   */
  async verifyToken(userId: string, token: string): Promise<boolean> {
    const record = await this.mfaRepo.findOne({ where: { userId } });
    if (!record) {
      throw new NotFoundException('MFA not set up for this user');
    }

    const base32 = decryptSecret(record.secret);
    return verifyTotpToken(base32, token);
  }

  /**
   * Enable MFA for the user after they verify the first token.
   * Returns true if the token is valid and MFA was enabled.
   */
  async enableMfa(userId: string, token: string): Promise<boolean> {
    const record = await this.mfaRepo.findOne({ where: { userId } });
    if (!record) {
      throw new NotFoundException('MFA not set up for this user');
    }
    if (record.isEnabled) {
      throw new BadRequestException('MFA is already enabled');
    }

    const base32 = decryptSecret(record.secret);
    const isValid = verifyTotpToken(base32, token);

    if (!isValid) return false;

    record.isEnabled = true;
    await this.mfaRepo.save(record);

    this.logger.log(`MFA enabled for user [${userId}]`);
    return true;
  }

  /**
   * Disable MFA for the user. Deletes the MFA record entirely.
   */
  async disableMfa(userId: string): Promise<void> {
    const record = await this.mfaRepo.findOne({ where: { userId } });
    if (!record) return; // Already not set up

    await this.mfaRepo.remove(record);
    this.logger.log(`MFA disabled for user [${userId}]`);
  }

  /**
   * Generate 10 random 8-character alphanumeric backup codes.
   * ONLY returns plaintext — caller is responsible for hashing before storage.
   */
  generateBackupCodes(): string[] {
    const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Exclude ambiguous chars
    const codes: string[] = [];

    for (let i = 0; i < BACKUP_CODE_COUNT; i++) {
      let code = '';
      const bytes = crypto.randomBytes(BACKUP_CODE_LENGTH);
      for (let j = 0; j < BACKUP_CODE_LENGTH; j++) {
        code += charset[bytes[j] % charset.length];
      }
      codes.push(code);
    }

    return codes;
  }

  /**
   * Attempt to use a backup code. The code is compared against all stored
   * hashed codes. If a match is found, the code is invalidated (one-time use).
   * Returns true if the code was valid and consumed.
   */
  async useBackupCode(userId: string, code: string): Promise<boolean> {
    const record = await this.mfaRepo.findOne({ where: { userId } });
    if (!record || !record.backupCodes || record.backupCodes.length === 0) {
      return false;
    }

    const normalised = code.toUpperCase().trim();

    // Check each stored hash — O(n) but n is at most 10
    for (let i = 0; i < record.backupCodes.length; i++) {
      const isMatch = await bcrypt.compare(normalised, record.backupCodes[i]);
      if (isMatch) {
        // Remove the used code (splice and save)
        record.backupCodes.splice(i, 1);
        await this.mfaRepo.save(record);

        this.logger.log(
          `Backup code consumed for user [${userId}]. Remaining: ${record.backupCodes.length}`,
        );
        return true;
      }
    }

    return false;
  }

  /**
   * Check whether MFA is enabled for the user.
   */
  async isMfaEnabled(userId: string): Promise<boolean> {
    const record = await this.mfaRepo.findOne({ where: { userId } });
    return !!record?.isEnabled;
  }

  /**
   * SPRINT 4.6 — Reset MFA par un administrateur (récupération de compte).
   * NON DESTRUCTIF : on désactive (is_enabled=false) sans SUPPRIMER la ligne
   * `mfa_secrets` (conformément à l'interdiction de suppression de données MFA).
   * L'utilisateur devra ré-enrôler (nouveau secret) à sa prochaine connexion.
   * L'appelant (contrôleur) est responsable du RBAC, de la justification et de l'audit.
   */
  async adminResetMfa(targetUserId: string): Promise<{ reset: boolean; existed: boolean }> {
    const record = await this.mfaRepo.findOne({ where: { userId: targetUserId } });
    if (!record) return { reset: false, existed: false };
    if (record.isEnabled !== false) {
      record.isEnabled = false;
      await this.mfaRepo.save(record);
    }
    this.logger.warn(
      `[MFA][ADMIN-RESET] MFA désactivée (non destructif) pour user [${targetUserId}] — ré-enrôlement requis`,
    );
    return { reset: true, existed: true };
  }

  /**
   * SPRINT 4.6 — Régénère les codes de secours (révoque les anciens, usage unique).
   * Le contrôleur DOIT exiger une vérification TOTP courante avant d'appeler ceci.
   */
  async regenerateBackupCodes(userId: string): Promise<string[]> {
    const record = await this.mfaRepo.findOne({ where: { userId } });
    if (!record) throw new NotFoundException('MFA not set up for this user');
    const plainCodes = this.generateBackupCodes();
    record.backupCodes = await Promise.all(
      plainCodes.map((code) => bcrypt.hash(code, BCRYPT_ROUNDS)),
    );
    await this.mfaRepo.save(record);
    this.logger.log(
      `Backup codes regenerated for user [${userId}] (anciens révoqués)`,
    );
    return plainCodes;
  }

  /** SPRINT 4.6 — Nombre de codes de secours restants (pour alerte UX). */
  async remainingBackupCodes(userId: string): Promise<number> {
    const record = await this.mfaRepo.findOne({ where: { userId } });
    return record?.backupCodes?.length ?? 0;
  }
}
