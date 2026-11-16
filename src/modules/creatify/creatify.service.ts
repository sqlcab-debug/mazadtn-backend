import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CreatifyConfig } from './creatify.config';
import { CreatifyClient, CreatifyLinkToVideo } from './creatify.client';
import { CreatifyVideoJob } from './entities/creatify-video-job.entity';
import { CreatifyJobStatus, isTerminal, mapProviderStatus } from './enums/creatify-status.enum';
import { buildArabicScript, MarketingContext } from './arabic/arabic-script.builder';
import { validateArabicScript, ArabicValidationResult } from './arabic/arabic-validator';
import { CreateCreatifyVideoDto } from './dto/create-video.dto';
import { PreviewScriptDto } from './dto/preview-script.dto';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';

interface ResolvedTarget {
  lotId?: string | null;
  saleId?: string | null;
  sourceUrl: string;
  context: MarketingContext;
}

export interface ScriptPreview {
  lotId?: string | null;
  saleId?: string | null;
  sourceUrl: string;
  language: 'ar';
  languagePolicy: 'ARABIC_ONLY';
  providerLanguageToken: string;
  script: string;
  aspectRatio: string;
  videoLength: number;
  estimatedCredits: number;
  arabicValidation: ArabicValidationResult;
}

const DEFAULT_ASPECT = '9x16';
const DEFAULT_LENGTH = 30;
const CREATE_CREDITS_PER_30S = 5; // docs.creatify.ai (estimation prudente)

@Injectable()
export class CreatifyService {
  private readonly logger = new Logger('CreatifyService');
  private voiceCache: { id: string; language: string; at: number } | null = null;
  private readonly VOICE_TTL = 30 * 60 * 1000;

  constructor(
    private readonly config: CreatifyConfig,
    private readonly client: CreatifyClient,
    private readonly dataSource: DataSource,
    @InjectRepository(CreatifyVideoJob)
    private readonly jobs: Repository<CreatifyVideoJob>,
    @Optional() private readonly activityLogs?: ActivityLogsService,
  ) {}

  // ── APERÇU (aucun crédit, offline) ─────────────────────────────────────────

  async buildPreview(dto: PreviewScriptDto): Promise<ScriptPreview> {
    const target = await this.resolveTarget(dto.lotId, dto.saleId);
    const script = buildArabicScript(target.context);
    const arabicValidation = validateArabicScript(script);
    const videoLength = dto.videoLength ?? DEFAULT_LENGTH;
    return {
      lotId: target.lotId ?? null,
      saleId: target.saleId ?? null,
      sourceUrl: target.sourceUrl,
      language: 'ar',
      languagePolicy: 'ARABIC_ONLY',
      providerLanguageToken: this.config.arabicLanguageToken,
      script,
      aspectRatio: dto.aspectRatio ?? DEFAULT_ASPECT,
      videoLength,
      estimatedCredits: Math.ceil(videoLength / 30) * CREATE_CREDITS_PER_30S,
      arabicValidation,
    };
  }

  // ── CRÉATION (consomme des crédits — action admin explicite uniquement) ─────

  async createVideo(
    dto: CreateCreatifyVideoDto,
    actor: { id?: string; email?: string },
  ): Promise<CreatifyVideoJob> {
    if (!this.config.enabled) {
      throw new ForbiddenException('Creatify est désactivé (CREATIFY_ENABLED=false).');
    }
    if (!this.config.hasCredentials) {
      throw new ForbiddenException('Creatify: credentials backend absents (API_ID/API_KEY).');
    }

    // Idempotence explicite (clé fournie) → renvoie le job existant.
    if (dto.idempotencyKey) {
      const existing = await this.jobs.findOne({ where: { idempotencyKey: dto.idempotencyKey } });
      if (existing) return existing;
    }

    const target = await this.resolveTarget(dto.lotId, dto.saleId);

    // Anti double-clic : job non terminal récent sur la même cible par le même opérateur.
    await this.assertNoRecentDuplicate(target, actor);

    // Gardes FinOps.
    await this.assertQuotas();

    // Script arabe : édité par l'admin OU construit côté backend — TOUJOURS re-validé.
    const script = (dto.script && dto.script.trim()) || buildArabicScript(target.context);
    const validation = validateArabicScript(script);
    if (!validation.passed) {
      throw new BadRequestException({
        message: 'Le script ne respecte pas la politique ARABIC_ONLY.',
        reasons: validation.reasons,
        arabicRatio: validation.arabicRatio,
      });
    }

    // Voix arabe (obligatoire — sinon on refuse de générer).
    const voice = await this.resolveArabicVoice();

    const videoLength = dto.videoLength ?? DEFAULT_LENGTH;
    const aspectRatio = dto.aspectRatio ?? DEFAULT_ASPECT;

    // Persiste le job PENDING AVANT tout appel externe (traçabilité + idempotence).
    let job = this.jobs.create({
      provider: 'creatify',
      lotId: target.lotId ?? null,
      saleId: target.saleId ?? null,
      sourceUrl: target.sourceUrl,
      status: CreatifyJobStatus.PENDING,
      progress: 0,
      language: 'ar',
      locale: null, // jamais 'ar-TN' sans confirmation provider
      scriptArabic: script,
      voiceId: voice.id,
      voiceLanguage: voice.language,
      subtitleLanguage: 'ar',
      arabicValidationPassed: true,
      aspectRatio,
      videoLength,
      idempotencyKey: dto.idempotencyKey ?? null,
      createdBy: actor.id ?? null,
      createdByEmail: actor.email ?? null,
    });
    job = await this.jobs.save(job);

    try {
      // Étape 1 — créer le lien Creatify depuis l'URL publique MazadTN.
      const link = await this.client.createLink(target.sourceUrl);
      job.creatifyLinkId = link.id;
      await this.jobs.save(job);

      // Étape 2 — créer la vidéo (script ARABE imposé + voix arabe + langue arabe).
      const payload: Record<string, unknown> = {
        link: link.id,
        language: this.config.arabicLanguageToken, // verrou langue backend
        override_script: script, // on n'autorise jamais Creatify à déduire la langue de la page
        override_voice: voice.id,
        aspect_ratio: aspectRatio,
        video_length: videoLength,
        no_caption: false, // sous-titres arabes activés
      };
      if (this.config.webhookUrl) payload.webhook_url = this.config.webhookUrl;

      const resp = await this.client.createLinkToVideo(payload);
      this.applyProvider(job, resp);
      job.creatifyJobId = resp.id;
      job = await this.jobs.save(job);
    } catch (e: unknown) {
      job.status = CreatifyJobStatus.FAILED;
      job.failedReason = this.errText(e);
      await this.jobs.save(job);
      this.audit('creatify.video.failed', job, actor);
      throw e;
    }

    this.audit('creatify.video.created', job, actor);
    return job;
  }

  // ── SYNCHRO / POLLING / WEBHOOK ────────────────────────────────────────────

  async refresh(id: string): Promise<CreatifyVideoJob> {
    const job = await this.getOrThrow(id);
    if (isTerminal(job.status)) return job;
    if (!job.creatifyJobId) return job;
    if (!this.config.enabled || !this.config.hasCredentials) return job;
    const resp = await this.client.getLinkToVideo(job.creatifyJobId);
    this.applyProvider(job, resp);
    return this.jobs.save(job);
  }

  /**
   * Webhook : Creatify NE fournit PAS de signature → le body est NON FIABLE.
   * On corrèle par `id`, on IGNORE tout job inconnu, et on relit l'état RÉEL via GET
   * authentifié (source d'autorité). Idempotent.
   */
  async handleWebhook(providerId: string): Promise<{ handled: boolean; reason?: string }> {
    const id = String(providerId || '').trim();
    if (!id) return { handled: false, reason: 'missing_id' };

    const job = await this.jobs.findOne({ where: { creatifyJobId: id } });
    if (!job) {
      // Empêche toute modification de jobs inconnus.
      this.logger.warn(`Webhook Creatify: job inconnu ${id} ignoré.`);
      return { handled: false, reason: 'unknown_job' };
    }
    if (isTerminal(job.status)) {
      return { handled: true, reason: 'idempotent_terminal' };
    }
    if (!this.config.hasCredentials) {
      // Sans credentials on ne peut pas re-vérifier → on n'applique rien (pas de confiance au body).
      return { handled: false, reason: 'no_credentials_for_verify' };
    }
    const resp = await this.client.getLinkToVideo(id);
    this.applyProvider(job, resp);
    await this.jobs.save(job);
    this.audit('creatify.video.webhook', job, { email: 'creatify-webhook' });
    return { handled: true };
  }

  /** Jobs non terminaux à rafraîchir (polling borné). */
  async findPollable(limit: number): Promise<CreatifyVideoJob[]> {
    return this.jobs
      .createQueryBuilder('j')
      .where('j.status IN (:...s)', { s: [CreatifyJobStatus.PENDING, CreatifyJobStatus.PROCESSING] })
      .andWhere('j.creatify_job_id IS NOT NULL')
      .orderBy('j.updated_at', 'ASC')
      .limit(limit)
      .getMany();
  }

  // ── LECTURE ─────────────────────────────────────────────────────────────────

  async list(filter: { status?: string; limit?: number }): Promise<CreatifyVideoJob[]> {
    const qb = this.jobs.createQueryBuilder('j').orderBy('j.created_at', 'DESC');
    const st = String(filter.status || '').toUpperCase();
    if (['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'].includes(st)) {
      qb.where('j.status = :st', { st });
    }
    qb.limit(Math.min(Math.max(filter.limit || 100, 1), 500));
    return qb.getMany();
  }

  async getOrThrow(id: string): Promise<CreatifyVideoJob> {
    const job = await this.jobs.findOne({ where: { id } });
    if (!job) throw new NotFoundException('Job vidéo introuvable.');
    return job;
  }

  /** Archive locale (n'affecte pas Creatify). */
  async archive(id: string, actor: { email?: string }): Promise<{ archived: boolean }> {
    const job = await this.getOrThrow(id);
    await this.jobs.delete({ id: job.id });
    this.audit('creatify.video.archived', job, actor);
    return { archived: true };
  }

  safeConfigSummary() {
    return this.config.summarySafe();
  }

  /** Persiste une entité job (utilisé par le polling borné). */
  saveRaw(job: CreatifyVideoJob): Promise<CreatifyVideoJob> {
    return this.jobs.save(job);
  }

  // ── Interne ─────────────────────────────────────────────────────────────────

  private applyProvider(job: CreatifyVideoJob, resp: CreatifyLinkToVideo): void {
    job.providerStatus = resp.status ?? job.providerStatus;
    job.status = mapProviderStatus(resp.status);
    const prog = typeof resp.progress === 'string' ? parseFloat(resp.progress) : resp.progress;
    if (Number.isFinite(prog as number)) job.progress = Math.max(0, Math.min(1, prog as number));
    const firstOutput = Array.isArray(resp.outputs) && resp.outputs.length ? String(resp.outputs[0]) : null;
    job.videoUrl = resp.video_output || firstOutput || job.videoUrl || null;
    const firstPreview = Array.isArray(resp.previews) && resp.previews.length ? String(resp.previews[0]) : null;
    job.previewUrl = resp.video_thumbnail || resp.preview || firstPreview || job.previewUrl || null;
    job.editorUrl = resp.editor_url || job.editorUrl || null;
    if (resp.credits_used !== undefined && resp.credits_used !== null) {
      job.creditsUsed = Number(resp.credits_used);
    }
    if (resp.failed_reason) job.failedReason = String(resp.failed_reason);
    job.lastSyncedAt = new Date();
    if (job.status === CreatifyJobStatus.COMPLETED && !job.completedAt) {
      job.completedAt = new Date();
      job.progress = 1;
    }
  }

  private async assertQuotas(): Promise<void> {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const daily = await this.jobs
      .createQueryBuilder('j')
      .where('j.created_at >= :d', { d: startOfDay.toISOString() })
      .getCount();
    if (daily >= this.config.maxDailyJobs) {
      throw new ForbiddenException(
        `Quota quotidien Creatify atteint (${this.config.maxDailyJobs}/jour).`,
      );
    }
    const active = await this.jobs
      .createQueryBuilder('j')
      .where('j.status IN (:...s)', { s: [CreatifyJobStatus.PENDING, CreatifyJobStatus.PROCESSING] })
      .getCount();
    if (active >= this.config.maxConcurrentJobs) {
      throw new ConflictException(
        `Trop de jobs Creatify en cours (${this.config.maxConcurrentJobs} max). Réessayez plus tard.`,
      );
    }
  }

  private async assertNoRecentDuplicate(
    target: ResolvedTarget,
    actor: { id?: string; email?: string },
  ): Promise<void> {
    const since = new Date(Date.now() - 60 * 1000).toISOString();
    const qb = this.jobs
      .createQueryBuilder('j')
      .where('j.status IN (:...s)', { s: [CreatifyJobStatus.PENDING, CreatifyJobStatus.PROCESSING] })
      .andWhere('j.created_at >= :since', { since });
    if (target.lotId) qb.andWhere('j.lot_id = :lot', { lot: target.lotId });
    else if (target.saleId) qb.andWhere('j.sale_id = :sale', { sale: target.saleId });
    if (actor.id) qb.andWhere('j.created_by = :uid', { uid: actor.id });
    const dup = await qb.getCount();
    if (dup > 0) {
      throw new ConflictException(
        'Une génération est déjà en cours pour cet élément (anti double-clic).',
      );
    }
  }

  /** Résout une voix arabe : pin config sinon découverte via /voices (accent_name). */
  private async resolveArabicVoice(): Promise<{ id: string; language: string }> {
    if (this.config.arabicVoiceId) {
      return { id: this.config.arabicVoiceId, language: 'ar' };
    }
    if (this.voiceCache && Date.now() - this.voiceCache.at < this.VOICE_TTL) {
      return { id: this.voiceCache.id, language: this.voiceCache.language };
    }
    const voices = await this.client.getVoices();
    const rx = this.config.arabicAccentMatch;
    for (const v of voices || []) {
      for (const acc of v.accents || []) {
        const label = String(acc.accent_name || v.name || '');
        if (rx.test(label)) {
          const resolved = { id: acc.id, language: label, at: Date.now() };
          this.voiceCache = resolved;
          return { id: resolved.id, language: resolved.language };
        }
      }
    }
    throw new BadRequestException(
      "Aucune voix arabe trouvée sur le compte Creatify (politique ARABIC_ONLY) — " +
        'configurez CREATIFY_ARABIC_VOICE_ID ou vérifiez /voices.',
    );
  }

  private async resolveTarget(
    lotId?: string,
    saleId?: string,
  ): Promise<ResolvedTarget> {
    if (!!lotId === !!saleId) {
      throw new BadRequestException('Fournir exactement un identifiant : lotId OU saleId.');
    }
    const base = this.config.frontendBaseUrl;

    if (lotId) {
      const row = await this.fetchLot(lotId);
      if (!row) throw new NotFoundException('Lot introuvable.');
      const slug = row.slug || row.id;
      return {
        lotId: row.id,
        saleId: row.sale_id ?? null,
        sourceUrl: `${base}/lot/${slug}`,
        context: {
          title: row.title,
          category: row.category_name ?? null,
          brand: row.brand ?? null,
          model: row.model ?? null,
          year: row.year ?? row.model_year ?? null,
          reference: row.reference ?? row.lot_number ?? null,
          specs: this.extractSpecs(row),
          startingPrice: row.starting_price ?? null,
          currency: row.currency ?? 'TND',
          location: row.location_city ?? row.location ?? row.sale_location ?? null,
          saleDate: row.sale_starts_at ?? row.starts_at ?? null,
        },
      };
    }

    const sale = await this.fetchSale(saleId as string);
    if (!sale) throw new NotFoundException('Vente introuvable.');
    const slug = sale.slug || sale.id;
    return {
      lotId: null,
      saleId: sale.id,
      sourceUrl: `${base}/vente/${slug}`,
      context: {
        title: sale.title,
        category: null,
        reference: null,
        startingPrice: null,
        currency: 'TND',
        location: sale.location_city ?? sale.location ?? null,
        saleDate: sale.starts_at ?? null,
      },
    };
  }

  /** Identifiant = UUID réel ? (sinon on résout par slug / référence / numéro). */
  private static readonly UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  private async fetchLot(key: string): Promise<any | null> {
    const raw = String(key ?? '').trim();
    let row = await this.lotByKey(raw);
    // Tolérance UX : l'admin copie parfois le libellé affiché avec un préfixe
    // « L- » / « L » (ex. « L-Lot-79-12 » alors que la référence est « Lot-79-12 »).
    if (!row && !CreatifyService.UUID_RE.test(raw)) {
      const stripped = raw.replace(/^l[-\s.]+/i, '').trim();
      if (stripped && stripped !== raw) row = await this.lotByKey(stripped);
    }
    return row;
  }

  /** Résout un lot par UUID OU identifiant lisible (slug / reference / lot_number). */
  private async lotByKey(k: string): Promise<any | null> {
    if (!k) return null;
    const isUuid = CreatifyService.UUID_RE.test(k);
    const where = isUuid
      ? 'WHERE l.id = $1'
      : 'WHERE l.slug = $1 OR LOWER(l.reference::text) = LOWER($1) OR LOWER(l.lot_number::text) = LOWER($1)';
    try {
      const rows = await this.dataSource.query(
        `SELECT l.*, c.name AS category_name,
                s.slug AS sale_slug, s.title AS sale_title,
                s.starts_at AS sale_starts_at
           FROM mazadtn.lots l
           LEFT JOIN mazadtn.categories c ON c.id = l.category_id
           LEFT JOIN mazadtn.sales s ON s.id = l.sale_id
          ${where}
          LIMIT 1`,
        [k],
      );
      return rows?.[0] || null;
    } catch {
      const rows = await this.dataSource
        .query(`SELECT l.* FROM mazadtn.lots l ${where} LIMIT 1`, [k])
        .catch(() => []);
      return rows?.[0] || null;
    }
  }

  private async fetchSale(key: string): Promise<any | null> {
    // Accepte un UUID OU un identifiant lisible (slug / reference).
    const k = String(key ?? '').trim();
    const isUuid = CreatifyService.UUID_RE.test(k);
    const where = isUuid ? 'WHERE s.id = $1' : 'WHERE s.slug = $1';
    const rows = await this.dataSource
      .query(`SELECT s.* FROM mazadtn.sales s ${where} LIMIT 1`, [k])
      .catch(() => []);
    return rows?.[0] || null;
  }

  /** Récupère des caractéristiques éventuelles sans supposer un schéma précis. */
  private extractSpecs(row: any): string[] {
    const out: string[] = [];
    const attrs = row?.attributes ?? row?.specs ?? row?.characteristics;
    if (attrs && typeof attrs === 'object') {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === '') continue;
        out.push(`${k}: ${v}`);
        if (out.length >= 5) break;
      }
    }
    return out;
  }

  private errText(e: unknown): string {
    if (e && typeof e === 'object' && 'message' in e) {
      return String((e as { message: unknown }).message).slice(0, 900);
    }
    return String(e).slice(0, 900);
  }

  private audit(action: string, job: CreatifyVideoJob, actor: { email?: string }): void {
    try {
      this.activityLogs?.create({
        action,
        entity: 'creatify_video_job',
        entityId: job.id,
        userEmail: actor.email || null,
        details: `${job.status} · lot=${job.lotId || '-'} · sale=${job.saleId || '-'}`,
        metadata: {
          status: job.status,
          providerStatus: job.providerStatus,
          creatifyJobId: job.creatifyJobId,
          creditsUsed: job.creditsUsed,
          language: 'ar',
        },
      } as any);
    } catch {
      /* audit best-effort */
    }
  }
}
