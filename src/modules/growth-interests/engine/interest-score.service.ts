import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { InterestDimension, ActivityLevel, PROFILE_STALE_DAYS } from '../growth-interests.constants';
import { InterestDecayService } from './interest-decay.service';
import { WeightsService } from '../weights.service';
import { SegmentEnrichmentService } from './segment-enrichment.service';
import type { InterestSignal, SignalExtraction } from './interest-signal.service';

/**
 * InterestScoreService — cœur de scoring (Phase 4) + rafraîchissement de profil.
 *
 * Pour chaque signal : journalise `growth_interest_events`, met à jour le score
 * `growth_interest_scores` (running decay reproductible), trace `growth_interest_history`.
 * Puis recompose le profil `growth_interest_profiles` + enrichit les segments (shadow).
 * SHADOW only — n'écrit QUE des tables growth_interest_* (+ segments G0.3). Ne lève jamais.
 */
@Injectable()
export class InterestScoreService {
  private readonly logger = new Logger('InterestScore');
  private readonly stats = { events: 0, signals: 0, profilesTouched: 0, errors: 0 };

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly decay: InterestDecayService,
    private readonly weights: WeightsService,
    private readonly segments: SegmentEnrichmentService,
  ) {}

  getStats() {
    return { ...this.stats };
  }

  /** Ingestion d'une extraction de signaux (depuis le listener). */
  async ingest(ex: SignalExtraction): Promise<void> {
    if (!ex.userId || !ex.signals.length) {
      // Un événement onboarding sans signal comportemental crée quand même le profil.
      if (ex.userId) await this.ensureProfile(ex.userId, ex.occurredAt);
      return;
    }
    try {
      this.stats.events++;
      const halfLife = await this.weights.param('decay.halfLifeDays', 180);
      const satK = await this.weights.param('score.saturationK', 50);
      for (const s of ex.signals) {
        await this.applySignal(ex.userId, s, ex.occurredAt, halfLife, satK);
        this.stats.signals++;
      }
      await this.refreshProfile(ex.userId, halfLife, satK);
    } catch (e: any) {
      this.stats.errors++;
      this.logger.warn(`ingest(user=${ex.userId}) échec (non bloquant): ${e?.message}`);
    }
  }

  private async applySignal(
    userId: string,
    s: InterestSignal,
    occurredAt: Date,
    halfLife: number,
    satK: number,
  ): Promise<void> {
    // Journal reproductible.
    await this.ds.query(
      `INSERT INTO mazadtn.growth_interest_events (user_id, event_type, dimension, key, weight, confidence, source, occurred_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [userId, s.source, s.dimension, s.key, s.weight, s.confidence, s.source, occurredAt.toISOString()],
    );

    // Score courant (running decay).
    const rows = await this.ds.query(
      `SELECT score, last_event_at FROM mazadtn.growth_interest_scores
       WHERE user_id=$1 AND dimension=$2 AND key=$3`,
      [userId, s.dimension, s.key],
    );
    const prev = rows?.[0];
    const prevScore = prev ? Number(prev.score) : 0;
    const prevAtMs = prev?.last_event_at ? new Date(prev.last_event_at).getTime() : null;
    const nowMs = occurredAt.getTime();
    const newScore = this.decay.accumulate(prevScore, prevAtMs, nowMs, s.weight, s.confidence, halfLife);
    const score0100 = this.decay.normalize0100(newScore, satK);

    await this.ds.query(
      `INSERT INTO mazadtn.growth_interest_scores (user_id, dimension, key, score, score_0_100, confidence, event_count, last_event_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,1,$7,NOW())
       ON CONFLICT (user_id, dimension, key) DO UPDATE SET
         score=$4, score_0_100=$5, confidence=$6,
         event_count = mazadtn.growth_interest_scores.event_count + 1,
         last_event_at=$7, updated_at=NOW()`,
      [userId, s.dimension, s.key, newScore, score0100, s.confidence, occurredAt.toISOString()],
    );

    await this.ds.query(
      `INSERT INTO mazadtn.growth_interest_history (user_id, dimension, key, score_0_100, reason)
       VALUES ($1,$2,$3,$4,'signal')`,
      [userId, s.dimension, s.key, score0100],
    );
  }

  /** Crée un profil vide si absent (onboarding). */
  private async ensureProfile(userId: string, at: Date): Promise<void> {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_interest_profiles (user_id, activity_level, last_activity_at, computed_at)
         VALUES ($1,$2,$3,NOW())
         ON CONFLICT (user_id) DO UPDATE SET last_activity_at=$3, updated_at=NOW()`,
        [userId, ActivityLevel.DORMANT, at.toISOString()],
      );
    } catch {
      /* non bloquant */
    }
  }

  /** Recompose le profil à partir des scores puis enrichit les segments. */
  async refreshProfile(userId: string, halfLife?: number, satK?: number): Promise<void> {
    const top = async (dimension: InterestDimension) => {
      const r = await this.ds.query(
        `SELECT key, score_0_100 FROM mazadtn.growth_interest_scores
         WHERE user_id=$1 AND dimension=$2 ORDER BY score_0_100 DESC, updated_at DESC LIMIT 5`,
        [userId, dimension],
      );
      return r ?? [];
    };
    const [cat, city, seller, band, behavior] = await Promise.all([
      top(InterestDimension.CATEGORY),
      top(InterestDimension.CITY),
      top(InterestDimension.SELLER),
      top(InterestDimension.PRICE_BAND),
      top(InterestDimension.BEHAVIOR),
    ]);

    const evc = await this.ds.query(
      `SELECT COUNT(*)::int AS n, MAX(occurred_at) AS last FROM mazadtn.growth_interest_events WHERE user_id=$1`,
      [userId],
    );
    const eventCount = Number(evc?.[0]?.n ?? 0);
    const lastActivity = evc?.[0]?.last ? new Date(evc[0].last) : null;
    const activityLevel = this.computeActivityLevel(eventCount, lastActivity);

    const scoreSummary = {
      category: cat, city, seller, price_band: band, behavior,
    };

    await this.ds.query(
      `INSERT INTO mazadtn.growth_interest_profiles
         (user_id, top_category, top_city, top_seller, budget_band, activity_level, score_summary, event_count, last_activity_at, computed_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         top_category=$2, top_city=$3, top_seller=$4, budget_band=$5, activity_level=$6,
         score_summary=$7, event_count=$8, last_activity_at=$9, computed_at=NOW(), updated_at=NOW()`,
      [
        userId,
        cat?.[0]?.key ?? null,
        city?.[0]?.key ?? null,
        seller?.[0]?.key ?? null,
        band?.[0]?.key ?? null,
        activityLevel,
        JSON.stringify(scoreSummary),
        eventCount,
        lastActivity ? lastActivity.toISOString() : null,
      ],
    );
    this.stats.profilesTouched++;

    // Enrichissement des segments (SHADOW).
    await this.segments.enrich(userId, {
      topCategory: cat?.[0]?.key ?? null,
      budgetBand: band?.[0]?.key ?? null,
      activityLevel,
      eventCount,
      behavior,
      categories: cat,
    });
  }

  private computeActivityLevel(eventCount: number, lastActivity: Date | null): ActivityLevel {
    if (eventCount === 0) return ActivityLevel.DORMANT;
    const days = lastActivity ? (Date.now() - lastActivity.getTime()) / 86_400_000 : 9999;
    if (days > 2 * PROFILE_STALE_DAYS) return ActivityLevel.DORMANT;
    if (days > PROFILE_STALE_DAYS) return ActivityLevel.LOW;
    if (eventCount >= 20) return ActivityLevel.HIGH;
    if (eventCount >= 5) return ActivityLevel.MEDIUM;
    return ActivityLevel.LOW;
  }

  /**
   * Recalcul reproductible d'un utilisateur : rejoue ses événements dans l'ordre.
   * Idempotent (repart de zéro pour cet utilisateur). Utilisé par l'admin.
   */
  async recalculateUser(userId: string): Promise<{ userId: string; scores: number }> {
    const halfLife = await this.weights.param('decay.halfLifeDays', 180);
    const satK = await this.weights.param('score.saturationK', 50);
    const events = await this.ds.query(
      `SELECT dimension, key, weight, confidence, occurred_at
       FROM mazadtn.growth_interest_events WHERE user_id=$1 ORDER BY occurred_at ASC, id ASC`,
      [userId],
    );
    // Recalcul en mémoire (déterministe) puis écriture.
    const acc = new Map<string, { score: number; at: number; count: number }>();
    for (const e of events ?? []) {
      const k = `${e.dimension}|${e.key}`;
      const cur = acc.get(k) ?? { score: 0, at: 0, count: 0 };
      const evAt = new Date(e.occurred_at).getTime();
      const score = this.decay.accumulate(cur.score, cur.count ? cur.at : null, evAt, Number(e.weight), Number(e.confidence), halfLife);
      acc.set(k, { score, at: evAt, count: cur.count + 1 });
    }
    for (const [k, v] of acc) {
      const [dimension, key] = k.split('|');
      const score0100 = this.decay.normalize0100(v.score, satK);
      await this.ds.query(
        `INSERT INTO mazadtn.growth_interest_scores (user_id, dimension, key, score, score_0_100, confidence, event_count, last_event_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,1,$6,$7,NOW())
         ON CONFLICT (user_id, dimension, key) DO UPDATE SET
           score=$4, score_0_100=$5, event_count=$6, last_event_at=$7, updated_at=NOW()`,
        [userId, dimension, key, v.score, score0100, v.count, new Date(v.at).toISOString()],
      );
    }
    await this.refreshProfile(userId, halfLife, satK);
    return { userId, scores: acc.size };
  }

  /** Recalcul global borné (admin). */
  async recalculateAll(limit = 500): Promise<{ users: number }> {
    const users = await this.ds.query(
      `SELECT DISTINCT user_id FROM mazadtn.growth_interest_events LIMIT $1`,
      [Math.min(limit, 5000)],
    );
    let n = 0;
    for (const u of users ?? []) {
      try { await this.recalculateUser(u.user_id); n++; } catch { /* non bloquant */ }
    }
    return { users: n };
  }
}
