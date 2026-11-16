import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { createHash } from 'crypto';
import { AI_PROVIDER, AIGenerationType } from '../ai-provider/ai-provider.types';
import type { AIProvider, AILanguage, MarketingChannel } from '../ai-provider/ai-provider.types';
import { buildSafeLotContext } from '../ai-provider/ai-input-sanitizer';
import { getPrompt } from '../ai-provider/prompt-registry';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { emitGrowth } from '../../common/growth-events';
import { computeReadiness } from './marketing-readiness';
import { validateContentPolicy } from './content-policy.validator';

const CHANNELS: MarketingChannel[] = ['facebook', 'instagram', 'tiktok', 'linkedin', 'seo', 'email'];
const LANGS: AILanguage[] = ['fr', 'ar', 'en'];
const MAX_VARIANTS = 3;

@Injectable()
export class MarketingContentService {
  private readonly logger = new Logger('MarketingContent');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(AI_PROVIDER) private readonly ai: AIProvider,
    private readonly config: GrowthConfigService,
    private readonly events: EventEmitter2,
  ) {}

  private async assertEnabled(extra?: () => Promise<boolean>) {
    if (!(await this.config.isAiEnabled())) {
      throw new ForbiddenException('IA désactivée (growth.ai.enabled=false).');
    }
    if (extra && !(await extra())) {
      throw new ForbiddenException('Capacité IA désactivée.');
    }
  }

  /** Construit le contexte SÛR du lot (allowlist + scrub, aucune PII). */
  private async buildContext(lotId: string) {
    const rows = await this.ds.query(
      `SELECT l.title, l.description, l.location_city, l.location_governorate,
              l.starting_price, l.reserve_price, l.starts_at, l.ends_at,
              l.view_count, l.bid_count,
              c.name_fr AS category,
              (SELECT COUNT(*) FROM mazadtn.lot_photos p WHERE p.lot_id = l.id) AS image_count,
              (SELECT COUNT(*) FROM mazadtn.lot_favorites f WHERE f.lot_id = l.id AND f.deleted_at IS NULL) AS favorite_count,
              (SELECT COUNT(DISTINCT b.bidder_user_id) FROM mazadtn.bids b WHERE b.lot_id = l.id) AS unique_bidders,
              s.seller_type
       FROM mazadtn.lots l
       LEFT JOIN mazadtn.categories c ON c.id = l.category_id
       LEFT JOIN mazadtn.sellers s ON s.id = l.seller_id
       WHERE l.id = $1 AND l.deleted_at IS NULL
       LIMIT 1`,
      [lotId],
    ).catch(() => []);
    if (!rows.length) return null;
    const r = rows[0];
    return buildSafeLotContext({
      title: r.title, description: r.description, category: r.category,
      startingPrice: r.starting_price, reservePrice: r.reserve_price,
      locationCity: r.location_city, locationGovernorate: r.location_governorate,
      auctionStart: r.starts_at, auctionEnd: r.ends_at,
      imageCount: r.image_count, viewCount: r.view_count, bidCount: r.bid_count,
      uniqueBidders: r.unique_bidders, sellerType: r.seller_type,
      // brand/model/year/condition/subcategory : non stockés en colonnes → null (signalés missing)
    });
  }

  private fingerprint(parts: Record<string, unknown>): string {
    return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 64);
  }

  // Résolution d'un identifiant de lot : UUID OU slug/référence/lot_number (+ tolérance
  // préfixe « L- » copié depuis l'UI). Renvoie le VRAI UUID du lot (stocké/tracé partout),
  // ou null si introuvable. Aligné sur le connecteur Creatify.
  private static readonly LOT_UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  private async lotIdByKey(k: string): Promise<string | null> {
    if (!k) return null;
    const isUuid = MarketingContentService.LOT_UUID_RE.test(k);
    const where = isUuid
      ? 'id = $1'
      : '(slug = $1 OR LOWER(reference::text) = LOWER($1) OR LOWER(lot_number::text) = LOWER($1))';
    const rows = await this.ds
      .query(`SELECT id FROM mazadtn.lots WHERE ${where} AND deleted_at IS NULL LIMIT 1`, [k])
      .catch(() => []);
    return rows?.[0]?.id || null;
  }

  private async resolveLotUuid(input: string): Promise<string | null> {
    const raw = String(input ?? '').trim();
    let id = await this.lotIdByKey(raw);
    if (!id && !MarketingContentService.LOT_UUID_RE.test(raw)) {
      const stripped = raw.replace(/^l[-\s.]+/i, '').trim();
      if (stripped && stripped !== raw) id = await this.lotIdByKey(stripped);
    }
    return id;
  }

  private async persistGeneration(row: {
    type: AIGenerationType; lotId: string; language: AILanguage; channel?: string | null;
    provider: string; model: string; promptName: string; promptVersion: number;
    fingerprint: string; status: string; output: any; usage: any; costEstimate: number;
    latencyMs: number; actorId?: string | null;
  }): Promise<string> {
    const res = await this.ds.query(
      `INSERT INTO mazadtn.growth_ai_generation
        (generation_type, entity_type, entity_id, language, channel, provider, model,
         prompt_name, prompt_version, input_fingerprint, status, structured_output,
         token_usage, cost_estimate, latency_ms, created_by)
       VALUES ($1,'LOT',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14,$15)
       RETURNING id`,
      [row.type, row.lotId, row.language, row.channel ?? null, row.provider, row.model,
       row.promptName, row.promptVersion, row.fingerprint, row.status,
       JSON.stringify(row.output ?? null), JSON.stringify(row.usage ?? null),
       row.costEstimate, row.latencyMs, row.actorId ?? null],
    );
    return res[0].id;
  }

  /** Analyse marketing du lot (structurée). */
  async analyzeLot(lotId: string, language: AILanguage, actorId?: string) {
    await this.assertEnabled();
    lotId = (await this.resolveLotUuid(lotId)) ?? lotId;
    const ctx = await this.buildContext(lotId);
    if (!ctx) throw new NotFoundException('Lot introuvable');
    const p = getPrompt('LOT_ANALYSIS_V1');
    emitGrowth(this.events, 'ai.generation_requested', { lotId, type: p.generationType }, actorId ?? null);
    try {
      const res = await this.ai.generateStructured({
        generationType: AIGenerationType.LOT_ANALYSIS, promptName: p.name, promptVersion: p.version,
        language, context: ctx,
      });
      const genId = await this.persistGeneration({
        type: AIGenerationType.LOT_ANALYSIS, lotId, language, provider: res.provider, model: res.model,
        promptName: p.name, promptVersion: p.version,
        fingerprint: this.fingerprint({ lotId, p: p.name, v: p.version, language, ctx }),
        status: res.status, output: res.data, usage: res.usage, costEstimate: res.usage.costEstimate,
        latencyMs: res.latencyMs, actorId,
      });
      emitGrowth(this.events, 'ai.generation_completed', { lotId, genId, status: res.status }, actorId ?? null);
      return { id: genId, status: res.status, analysis: res.data, usage: res.usage };
    } catch (e: any) {
      emitGrowth(this.events, 'ai.generation_failed', { lotId, error: e?.message }, actorId ?? null);
      return { id: null, status: 'FAILED', error: 'AI indisponible', analysis: null };
    }
  }

  /** Génère du contenu multicanal (drafts). Cost guard : ≤6 canaux, ≤3 variantes. */
  async generateContent(
    lotId: string,
    opts: { channels: MarketingChannel[]; language: AILanguage; variants?: number; angle?: string },
    actorId?: string,
  ) {
    await this.assertEnabled(() => this.config.isAiMarketingContentEnabled());
    const language = LANGS.includes(opts.language) ? opts.language : 'fr';
    const channels = (opts.channels || []).filter((c) => CHANNELS.includes(c));
    if (!channels.length) throw new BadRequestException('Aucun canal valide.');
    const variants = Math.max(1, Math.min(MAX_VARIANTS, opts.variants || 1));
    lotId = (await this.resolveLotUuid(lotId)) ?? lotId;
    const ctx = await this.buildContext(lotId);
    if (!ctx) throw new NotFoundException('Lot introuvable');
    const variantLabels: ('A' | 'B' | 'C')[] = ['A', 'B', 'C'];

    const drafts: any[] = [];
    for (const channel of channels) {
      const isSeo = channel === 'seo';
      const p = getPrompt(isSeo ? 'SEO_CONTENT_V1' : 'MARKETING_CONTENT_V1');
      const type = isSeo ? AIGenerationType.SEO_CONTENT : AIGenerationType.MARKETING_CONTENT;
      for (let i = 0; i < variants; i++) {
        const variant = variantLabels[i];
        emitGrowth(this.events, 'ai.generation_requested', { lotId, channel, variant }, actorId ?? null);
        try {
          const res = await this.ai.generateStructured({
            generationType: type, promptName: p.name, promptVersion: p.version,
            language, channel, variant, context: ctx, angle: opts.angle,
          });
          const policy = validateContentPolicy(res.data?.fields ?? res.data, ctx);
          const status = res.status !== 'OK' ? 'INVALID' : policy.valid ? 'DRAFT' : 'INVALID';
          const genId = await this.persistGeneration({
            type, lotId, language, channel, provider: res.provider, model: res.model,
            promptName: p.name, promptVersion: p.version,
            fingerprint: this.fingerprint({ lotId, channel, variant, language, p: p.name, ctx }),
            status: res.status, output: res.data, usage: res.usage, costEstimate: res.usage.costEstimate,
            latencyMs: res.latencyMs, actorId,
          });
          const draft = await this.ds.query(
            `INSERT INTO mazadtn.growth_marketing_content_draft
              (generation_id, lot_id, channel, language, variant, content, status, created_by)
             VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8) RETURNING id, status`,
            [genId, lotId, channel, language, variant, JSON.stringify(res.data), status, actorId ?? null],
          );
          drafts.push({ id: draft[0].id, channel, variant, language, status: draft[0].status, content: res.data, policyIssues: policy.issues });
          emitGrowth(this.events, 'ai.generation_completed', { lotId, channel, variant, status }, actorId ?? null);
        } catch (e: any) {
          emitGrowth(this.events, 'ai.generation_failed', { lotId, channel, error: e?.message }, actorId ?? null);
          drafts.push({ id: null, channel, variant, language, status: 'FAILED', content: null });
        }
      }
    }
    return { drafts };
  }

  /** Génère un script vidéo (structuré). */
  async generateVideoScript(lotId: string, language: AILanguage, actorId?: string) {
    await this.assertEnabled(() => this.config.isAiMarketingContentEnabled());
    lotId = (await this.resolveLotUuid(lotId)) ?? lotId;
    const ctx = await this.buildContext(lotId);
    if (!ctx) throw new NotFoundException('Lot introuvable');
    const p = getPrompt('VIDEO_SCRIPT_V1');
    try {
      const res = await this.ai.generateStructured({
        generationType: AIGenerationType.VIDEO_SCRIPT, promptName: p.name, promptVersion: p.version,
        language, context: ctx,
      });
      const genId = await this.persistGeneration({
        type: AIGenerationType.VIDEO_SCRIPT, lotId, language, provider: res.provider, model: res.model,
        promptName: p.name, promptVersion: p.version,
        fingerprint: this.fingerprint({ lotId, p: p.name, language, ctx }),
        status: res.status, output: res.data, usage: res.usage, costEstimate: res.usage.costEstimate,
        latencyMs: res.latencyMs, actorId,
      });
      return { id: genId, status: res.status, script: res.data };
    } catch (e: any) {
      emitGrowth(this.events, 'ai.generation_failed', { lotId, error: e?.message }, actorId ?? null);
      return { id: null, status: 'FAILED', script: null };
    }
  }

  /** Marketing Readiness Score (déterministe, sans LLM). */
  async getReadiness(lotId: string) {
    await this.assertEnabled(() => this.config.isAiReadinessEnabled());
    lotId = (await this.resolveLotUuid(lotId)) ?? lotId;
    const ctx = await this.buildContext(lotId);
    if (!ctx) throw new NotFoundException('Lot introuvable');
    return computeReadiness(ctx, Date.now());
  }

  async listGenerations(lotId: string) {
    lotId = (await this.resolveLotUuid(lotId)) ?? lotId;
    return this.ds.query(
      `SELECT id, generation_type, language, channel, provider, model, prompt_name,
              prompt_version, status, token_usage, cost_estimate, latency_ms, created_at
       FROM mazadtn.growth_ai_generation WHERE entity_id = $1
       ORDER BY created_at DESC LIMIT 100`,
      [lotId],
    );
  }

  async listDrafts(lotId: string) {
    lotId = (await this.resolveLotUuid(lotId)) ?? lotId;
    return this.ds.query(
      `SELECT id, channel, language, variant, content, status, reviewed_by, reviewed_at,
              rejection_reason, created_at
       FROM mazadtn.growth_marketing_content_draft WHERE lot_id = $1
       ORDER BY created_at DESC LIMIT 200`,
      [lotId],
    );
  }

  /** Approuve un draft — NE PUBLIE RIEN (valide le contenu pour usage futur). */
  async approveDraft(id: string, actorId?: string) {
    const rows = await this.ds.query(
      `SELECT status FROM mazadtn.growth_marketing_content_draft WHERE id = $1`,
      [id],
    );
    if (!rows.length) throw new NotFoundException('Draft introuvable');
    if (rows[0].status === 'INVALID') throw new BadRequestException('Un draft INVALID ne peut être approuvé.');
    await this.ds.query(
      `UPDATE mazadtn.growth_marketing_content_draft
       SET status='APPROVED', reviewed_by=$2, reviewed_at=NOW(), updated_at=NOW() WHERE id=$1`,
      [id, actorId ?? null],
    );
    emitGrowth(this.events, 'ai.draft_approved', { draftId: id }, actorId ?? null);
    return { id, status: 'APPROVED', published: false };
  }

  async rejectDraft(id: string, reason: string, actorId?: string) {
    const rows = await this.ds.query(
      `SELECT id FROM mazadtn.growth_marketing_content_draft WHERE id = $1`,
      [id],
    );
    if (!rows.length) throw new NotFoundException('Draft introuvable');
    await this.ds.query(
      `UPDATE mazadtn.growth_marketing_content_draft
       SET status='REJECTED', reviewed_by=$2, reviewed_at=NOW(), rejection_reason=$3, updated_at=NOW() WHERE id=$1`,
      [id, actorId ?? null, String(reason || '').slice(0, 500)],
    );
    emitGrowth(this.events, 'ai.draft_rejected', { draftId: id }, actorId ?? null);
    return { id, status: 'REJECTED' };
  }
}
