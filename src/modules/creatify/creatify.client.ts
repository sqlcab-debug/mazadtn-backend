import { Injectable, Logger } from '@nestjs/common';
import { CreatifyConfig } from './creatify.config';

export class CreatifyApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body?: unknown,
    public readonly transient = false,
  ) {
    super(message);
    this.name = 'CreatifyApiError';
  }
}

export interface CreatifyLink {
  id: string;
  url?: string;
  [k: string]: unknown;
}

export interface CreatifyLinkToVideo {
  id: string;
  status?: string;
  progress?: string | number;
  video_output?: string | null;
  video_thumbnail?: string | null;
  preview?: string | null;
  previews?: unknown[];
  editor_url?: string | null;
  credits_used?: number | null;
  failed_reason?: string | null;
  [k: string]: unknown;
}

export interface CreatifyAccent {
  id: string;
  accent_name?: string;
  preview_url?: string;
}
export interface CreatifyVoice {
  name?: string;
  gender?: string | null;
  accents?: CreatifyAccent[];
  [k: string]: unknown;
}

const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const MAX_RETRIES = 2;

/**
 * Client HTTP encapsulant TOTALEMENT l'API Creatify.
 * - Auth par en-têtes X-API-ID / X-API-KEY (jamais journalisés).
 * - Timeout (AbortController), retry BORNÉ uniquement sur erreurs transitoires.
 * - Logs structurés SANS secret ni corps sensible.
 * Ne connaît RIEN de la logique métier (langue, lot, etc.).
 */
@Injectable()
export class CreatifyClient {
  private readonly logger = new Logger('CreatifyClient');

  constructor(private readonly config: CreatifyConfig) {}

  // ── Endpoints officiels (docs.creatify.ai) ────────────────────────────────

  /** POST /links — crée un lien à partir d'une URL (extraction métadonnées). */
  createLink(url: string): Promise<CreatifyLink> {
    return this.request<CreatifyLink>('POST', '/links/', { url });
  }

  /** POST /link_to_videos — crée le job vidéo à partir d'un link id. */
  createLinkToVideo(payload: Record<string, unknown>): Promise<CreatifyLinkToVideo> {
    return this.request<CreatifyLinkToVideo>('POST', '/link_to_videos/', payload);
  }

  /** GET /link_to_videos/{id} — état du job (pending|in_queue|running|failed|done). */
  getLinkToVideo(id: string): Promise<CreatifyLinkToVideo> {
    return this.request<CreatifyLinkToVideo>('GET', `/link_to_videos/${encodeURIComponent(id)}/`);
  }

  /** GET /remaining_credits — crédits restants (gratuit). */
  getRemainingCredits(): Promise<{ remaining_credits?: number; [k: string]: unknown }> {
    return this.request('GET', '/remaining_credits/');
  }

  /** GET /voices — liste des voix + accents (pour résoudre une voix arabe). */
  getVoices(): Promise<CreatifyVoice[]> {
    return this.request<CreatifyVoice[]>('GET', '/voices/');
  }

  // ── Cœur transport ────────────────────────────────────────────────────────

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    body?: unknown,
  ): Promise<T> {
    if (!this.config.hasCredentials) {
      throw new CreatifyApiError('Creatify credentials manquants (API_ID/API_KEY).', 0, undefined, false);
    }
    const url = `${this.config.apiUrl}${path}`;

    let lastErr: unknown;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const started = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
      try {
        const res = await fetch(url, {
          method,
          headers: {
            'X-API-ID': this.config.apiId,
            'X-API-KEY': this.config.apiKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        const durationMs = Date.now() - started;
        const text = await res.text();
        let parsed: unknown = null;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = text;
        }

        if (!res.ok) {
          const transient = RETRYABLE_STATUSES.has(res.status);
          // Log SANS secret : méthode, path, status, durée. Jamais les en-têtes.
          this.logger.warn(
            `Creatify ${method} ${path} → HTTP ${res.status} (${durationMs}ms)${transient ? ' [transient]' : ''}`,
          );
          const err = new CreatifyApiError(
            `Creatify ${method} ${path} a échoué (HTTP ${res.status}).`,
            res.status,
            this.safeErrorBody(parsed),
            transient,
          );
          if (transient && attempt < MAX_RETRIES) {
            lastErr = err;
            await this.backoff(attempt);
            continue;
          }
          throw err;
        }

        this.logger.log(`Creatify ${method} ${path} → HTTP ${res.status} (${durationMs}ms)`);
        return parsed as T;
      } catch (e: unknown) {
        clearTimeout(timer);
        if (e instanceof CreatifyApiError) {
          if (e.transient && attempt < MAX_RETRIES) {
            lastErr = e;
            await this.backoff(attempt);
            continue;
          }
          throw e;
        }
        // Erreur réseau / timeout (AbortError) → transitoire.
        const isAbort = (e as { name?: string })?.name === 'AbortError';
        const msg = isAbort ? `timeout après ${this.config.timeoutMs}ms` : 'erreur réseau';
        this.logger.warn(`Creatify ${method} ${path} → ${msg}`);
        lastErr = new CreatifyApiError(`Creatify ${method} ${path} : ${msg}.`, 0, undefined, true);
        if (attempt < MAX_RETRIES) {
          await this.backoff(attempt);
          continue;
        }
        throw lastErr;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr instanceof Error ? lastErr : new CreatifyApiError('Creatify: échec inconnu.', 0);
  }

  private backoff(attempt: number): Promise<void> {
    const ms = 200 * Math.pow(3, attempt); // 200ms, 600ms
    return new Promise((r) => setTimeout(r, ms));
  }

  /** Ne conserve du corps d'erreur qu'un extrait court, jamais de secret. */
  private safeErrorBody(body: unknown): unknown {
    try {
      const s = typeof body === 'string' ? body : JSON.stringify(body);
      return s ? s.slice(0, 500) : undefined;
    } catch {
      return undefined;
    }
  }
}
