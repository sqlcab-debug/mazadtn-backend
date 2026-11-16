import { Injectable, Logger } from '@nestjs/common';

/**
 * Configuration Creatify — lue exclusivement côté backend.
 * Les secrets (API_ID / API_KEY) ne sont JAMAIS exposés au frontend ni journalisés.
 *
 * Variables d'environnement :
 *  - CREATIFY_ENABLED           (bool, défaut false) — kill-switch global
 *  - CREATIFY_API_URL           (défaut https://api.creatify.ai/api)
 *  - CREATIFY_API_ID            (secret)
 *  - CREATIFY_API_KEY           (secret)
 *  - CREATIFY_WEBHOOK_URL       (URL publique du webhook MazadTN, optionnelle)
 *  - CREATIFY_TIMEOUT_MS        (défaut 30000)
 *  - CREATIFY_MAX_DAILY_JOBS    (défaut 20) — garde FinOps coûts
 *  - CREATIFY_MAX_CONCURRENT_JOBS (défaut 3) — jobs non terminaux simultanés
 *  - CREATIFY_ARABIC_LANGUAGE   (token LanguageEnum, défaut 'arabic' — à confirmer en sandbox)
 *  - CREATIFY_ARABIC_VOICE_ID   (voice/accent id arabe VÉRIFIÉ en sandbox, optionnel)
 *  - CREATIFY_ARABIC_ACCENT_MATCH (regex insensible casse pour repérer un accent arabe, défaut 'arab')
 *  - FRONTEND_URL               (base des URLs publiques, défaut https://www.mazadtn.com)
 */
@Injectable()
export class CreatifyConfig {
  private readonly logger = new Logger('CreatifyConfig');

  get enabled(): boolean {
    return String(process.env.CREATIFY_ENABLED || 'false').toLowerCase() === 'true';
  }

  get apiUrl(): string {
    return (process.env.CREATIFY_API_URL || 'https://api.creatify.ai/api').replace(/\/+$/, '');
  }

  get apiId(): string {
    return process.env.CREATIFY_API_ID || '';
  }

  get apiKey(): string {
    return process.env.CREATIFY_API_KEY || '';
  }

  get webhookUrl(): string {
    return process.env.CREATIFY_WEBHOOK_URL || '';
  }

  get timeoutMs(): number {
    const n = parseInt(process.env.CREATIFY_TIMEOUT_MS || '30000', 10);
    return Number.isFinite(n) && n > 0 ? n : 30000;
  }

  get maxDailyJobs(): number {
    const n = parseInt(process.env.CREATIFY_MAX_DAILY_JOBS || '20', 10);
    return Number.isFinite(n) && n > 0 ? n : 20;
  }

  get maxConcurrentJobs(): number {
    const n = parseInt(process.env.CREATIFY_MAX_CONCURRENT_JOBS || '3', 10);
    return Number.isFinite(n) && n > 0 ? n : 3;
  }

  /**
   * Token de langue passé à Creatify (LanguageEnum). Défaut 'arabic'.
   * ⚠️ La valeur exacte acceptée par le compte DOIT être confirmée en sandbox
   * (OpenAPI LanguageEnum) — surchargeable sans redéploiement via env.
   */
  get arabicLanguageToken(): string {
    return (process.env.CREATIFY_ARABIC_LANGUAGE || 'arabic').trim();
  }

  /** Voice/accent id arabe épinglé (vérifié en sandbox). Vide → résolution dynamique via /voices. */
  get arabicVoiceId(): string {
    return (process.env.CREATIFY_ARABIC_VOICE_ID || '').trim();
  }

  /** Motif de reconnaissance d'un accent arabe dans /voices (accent_name), faute de champ langue. */
  get arabicAccentMatch(): RegExp {
    const raw = process.env.CREATIFY_ARABIC_ACCENT_MATCH || 'arab';
    try {
      return new RegExp(raw, 'i');
    } catch {
      return /arab/i;
    }
  }

  get frontendBaseUrl(): string {
    return (process.env.FRONTEND_URL || 'https://www.mazadtn.com').replace(/\/+$/, '');
  }

  /**
   * Les credentials sont-ils présents ? (sans révéler les valeurs)
   */
  get hasCredentials(): boolean {
    return this.apiId.length > 0 && this.apiKey.length > 0;
  }

  /**
   * État de config, SANS aucun secret — utilisable dans logs / réponses admin.
   */
  summarySafe(): Record<string, unknown> {
    return {
      enabled: this.enabled,
      apiUrl: this.apiUrl,
      hasApiId: this.apiId.length > 0,
      hasApiKey: this.apiKey.length > 0,
      webhookConfigured: this.webhookUrl.length > 0,
      timeoutMs: this.timeoutMs,
      maxDailyJobs: this.maxDailyJobs,
      maxConcurrentJobs: this.maxConcurrentJobs,
      arabicLanguageToken: this.arabicLanguageToken,
      arabicVoicePinned: this.arabicVoiceId.length > 0,
      languagePolicy: 'ARABIC_ONLY',
    };
  }
}
