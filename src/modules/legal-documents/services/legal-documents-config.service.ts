/**
 * LegalDocumentsConfigService — Feature flags & configuration
 * (Sprint legal-documents 2026-05-27)
 *
 * Centralise toutes les variables d'environnement du module.
 * Permet une activation progressive sans redeploiement de code.
 *
 * Variables d'environnement supportées :
 *
 *   LEGAL_DOCUMENTS_ENABLED=false          → désactive toute génération
 *   LEGAL_DOCUMENTS_SHADOW_MODE=true       → génère sans exposer à l'utilisateur
 *   LEGAL_DOCUMENTS_BILINGUAL_ENABLED=true → active le PDF bilingue
 *   LEGAL_DOCUMENTS_OFFICIAL_LANGUAGE=ar   → langue officielle
 *   LEGAL_DOCUMENTS_SECONDARY_LANGUAGE=fr  → langue secondaire
 *   LEGAL_DOCUMENTS_S3_BUCKET=...          → bucket S3
 *   LEGAL_DOCUMENTS_PUBLIC_VERIFY_BASE_URL=... → URL base QR
 *   LEGAL_DOCUMENTS_SIGNED_URL_TTL_SECONDS=900 → TTL signed URL
 *   LEGAL_DOCUMENTS_PDF_WATERMARK_AR=...
 *   LEGAL_DOCUMENTS_PDF_WATERMARK_FR=...
 *   LEGAL_DOCUMENTS_PDF_ENGINE=puppeteer   → puppeteer | pdfkit
 *
 * Stratégie de déploiement progressif (Phase 15) :
 *   Étape A — OFF    : ENABLED=false, SHADOW_MODE=true
 *   Étape B — SHADOW : ENABLED=true,  SHADOW_MODE=true
 *   Étape C — SOFT   : ENABLED=true,  SHADOW_MODE=false
 *   Étape D — FULL   : après validation manuelle complète
 */
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class LegalDocumentsConfigService {
  constructor(private readonly config: ConfigService) {}

  /** true → génération PV active */
  get enabled(): boolean {
    return this.getBool('LEGAL_DOCUMENTS_ENABLED', false);
  }

  /** true → génère mais n'expose pas à l'utilisateur (shadow mode) */
  get shadowMode(): boolean {
    return this.getBool('LEGAL_DOCUMENTS_SHADOW_MODE', true);
  }

  /** true → PDF bilingue (arabe + français). false → français seulement */
  get bilingualEnabled(): boolean {
    return this.getBool('LEGAL_DOCUMENTS_BILINGUAL_ENABLED', true);
  }

  /** 'ar' ou 'fr' — langue officielle légale */
  get officialLanguage(): 'ar' | 'fr' {
    const v = this.config.get<string>(
      'LEGAL_DOCUMENTS_OFFICIAL_LANGUAGE',
      'ar',
    );
    return v === 'fr' ? 'fr' : 'ar';
  }

  /** Bucket S3 dédié aux procès-verbaux */
  get s3Bucket(): string {
    return this.config.get<string>(
      'LEGAL_DOCUMENTS_S3_BUCKET',
      'mazadtn-prod-legal-documents',
    );
  }

  /** URL de base pour vérification QR */
  get publicVerifyBaseUrl(): string {
    return this.config.get<string>(
      'LEGAL_DOCUMENTS_PUBLIC_VERIFY_BASE_URL',
      'https://api.mazadtn.com/api/legal-documents/verify',
    );
  }

  /** TTL en secondes pour les signed URLs S3 */
  get signedUrlTtlSeconds(): number {
    return parseInt(
      this.config.get<string>('LEGAL_DOCUMENTS_SIGNED_URL_TTL_SECONDS', '900'),
      10,
    );
  }

  /** Watermark arabe (texte imprimé en fond de page) */
  get pdfWatermarkAr(): string {
    return this.config.get<string>(
      'LEGAL_DOCUMENTS_PDF_WATERMARK_AR',
      'وثيقة رسمية رقمية غير قابلة للتعديل',
    );
  }

  /** Watermark français */
  get pdfWatermarkFr(): string {
    return this.config.get<string>(
      'LEGAL_DOCUMENTS_PDF_WATERMARK_FR',
      'DOCUMENT OFFICIEL NUMÉRIQUE - IMMUTABLE',
    );
  }

  /** Moteur PDF : 'puppeteer' (défaut) ou 'pdfkit' */
  get pdfEngine(): 'puppeteer' | 'pdfkit' {
    const v = this.config.get<string>(
      'LEGAL_DOCUMENTS_PDF_ENGINE',
      'puppeteer',
    );
    return v === 'pdfkit' ? 'pdfkit' : 'puppeteer';
  }

  /** Chemin Chromium sur le système (pour puppeteer-core) */
  get chromiumPath(): string {
    return this.config.get<string>(
      'PUPPETEER_EXECUTABLE_PATH',
      '/usr/bin/chromium-browser',
    );
  }

  /**
   * P0-9 — true → fail-closed : en cas d'impossibilité de rendre l'arabe RTL
   * (moteur pdfkit, ou Chromium absent), refuser de produire un PV dégradé
   * plutôt que de tomber SILENCIEUSEMENT sur un PDF texte sans page arabe
   * officielle. Défaut : fermé (true) en production, ouvert (false) en dev.
   * Override explicite via LEGAL_DOCUMENTS_PDF_FAIL_CLOSED.
   */
  get failClosedOnArabicLoss(): boolean {
    const explicit = this.config.get<string>('LEGAL_DOCUMENTS_PDF_FAIL_CLOSED');
    if (explicit !== undefined && explicit !== null && explicit !== '') {
      return explicit.toLowerCase() !== 'false' && explicit !== '0';
    }
    const env = (
      this.config.get<string>('NODE_ENV') || 'development'
    ).toLowerCase();
    return env === 'production' || env === 'prod';
  }

  /** Helper : lit une boolean env var */
  private getBool(key: string, defaultValue: boolean): boolean {
    const val = this.config.get<string>(key);
    if (val === undefined || val === null || val === '') return defaultValue;
    return val.toLowerCase() !== 'false' && val !== '0';
  }
}
