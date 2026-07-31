/**
 * BillingConfigService — Feature flags & configuration du module Facturation Huissier.
 * Calque LegalDocumentsConfigService : activation progressive sans redeploiement de logique.
 *
 * Variables d'environnement :
 *   BAILIFF_BILLING_ENABLED=false           → désactive toute facturation (hooks no-op, endpoints 404)
 *   BAILIFF_BILLING_SHADOW_MODE=true        → génère factures sans les exposer aux huissiers
 *   BAILIFF_BILLING_DEFAULT_VAT_PERCENT=19  → TVA par défaut si aucun barème
 *   BAILIFF_BILLING_S3_BUCKET=...           → bucket S3 des PDF factures
 *   BAILIFF_BILLING_PDF_ENGINE=puppeteer    → puppeteer | pdfkit
 *   BAILIFF_BILLING_SIGNED_URL_TTL_SECONDS=900
 *
 * Stratégie de déploiement progressif :
 *   Étape A — OFF    : ENABLED=false, SHADOW=true   (présent, inactif)
 *   Étape B — SHADOW : ENABLED=true,  SHADOW=true   (génère, invisible huissier)
 *   Étape C — SOFT   : ENABLED=true,  SHADOW=false  (onglet visible)
 *   Étape D — FULL   : après validation manuelle
 */
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class BillingConfigService {
  constructor(private readonly config: ConfigService) {}

  /** true → facturation active (hooks émettent des factures) */
  get enabled(): boolean {
    return this.getBool('BAILIFF_BILLING_ENABLED', false);
  }

  /** true → génère mais n'expose pas aux huissiers (shadow mode) */
  get shadowMode(): boolean {
    return this.getBool('BAILIFF_BILLING_SHADOW_MODE', true);
  }

  /** true → onglet/endpoints huissier exposés (ENABLED && !SHADOW) */
  get exposedToBailiff(): boolean {
    return this.enabled && !this.shadowMode;
  }

  /** TVA par défaut appliquée si aucun barème ne la définit */
  get defaultVatPercent(): number {
    const v = parseFloat(
      this.config.get<string>('BAILIFF_BILLING_DEFAULT_VAT_PERCENT', '19'),
    );
    return Number.isFinite(v) ? v : 19;
  }

  /** Commission MazadTN prélevée sur les honoraires (% du sous-total HT, défaut 0) */
  get mazadtnCommissionPercent(): number {
    const v = parseFloat(
      this.config.get<string>('BAILIFF_BILLING_MAZADTN_COMMISSION_PERCENT', '0'),
    );
    return Number.isFinite(v) ? v : 0;
  }

  /** Bucket S3 dédié aux PDF de factures huissier */
  get s3Bucket(): string {
    return this.config.get<string>(
      'BAILIFF_BILLING_S3_BUCKET',
      'mazadtn-prod-bailiff-billing',
    );
  }

  /** Moteur PDF : 'puppeteer' (défaut) ou 'pdfkit' */
  get pdfEngine(): 'puppeteer' | 'pdfkit' {
    const v = this.config.get<string>('BAILIFF_BILLING_PDF_ENGINE', 'puppeteer');
    return v === 'pdfkit' ? 'pdfkit' : 'puppeteer';
  }

  /** TTL en secondes pour les signed URLs S3 des PDF */
  get signedUrlTtlSeconds(): number {
    return parseInt(
      this.config.get<string>('BAILIFF_BILLING_SIGNED_URL_TTL_SECONDS', '900'),
      10,
    );
  }

  /** Helper : lit une boolean env var */
  private getBool(key: string, defaultValue: boolean): boolean {
    const val = this.config.get<string>(key);
    if (val === undefined || val === null || val === '') return defaultValue;
    return val.toLowerCase() !== 'false' && val !== '0';
  }
}
