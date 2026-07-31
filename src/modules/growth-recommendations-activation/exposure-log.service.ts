import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface ExposureRow {
  userId?: string | null;
  context: string;
  recommendationId?: string | null;
  lotId?: string | null;
  saleId?: string | null;
  score?: number;
  rank?: number;
  explanation?: any;
  source?: string;
}

export interface DecisionRow {
  userId: string;
  context: string;
  lotId?: string | null;
  saleId?: string | null;
  matchId?: string | null;
  score?: number;
  rank?: number | null;
  explanation?: any;
  decision?: string;
  source?: string;
}

/**
 * ExposureLogService — journalise « ce que le moteur AURAIT recommandé » (Phase 3).
 * SHADOW : écrit uniquement growth_recommendation_exposures/decisions + audit. Aucune PII
 * brute (identifiants + scores + explications seulement). Ne lève jamais.
 */
@Injectable()
export class ExposureLogService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Journalise une ou plusieurs expositions (rank auto si non fourni). */
  async writeExposures(rows: ExposureRow[]): Promise<number> {
    let n = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      try {
        await this.ds.query(
          `INSERT INTO mazadtn.growth_recommendation_exposures
             (user_id, context, recommendation_id, lot_id, sale_id, score, rank, explanation_json, source, shadow, exposed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,NOW())`,
          [
            r.userId ?? null, r.context, r.recommendationId ?? null, r.lotId ?? null, r.saleId ?? null,
            Math.round(r.score ?? 0), r.rank ?? i + 1, JSON.stringify(r.explanation ?? []), r.source ?? null,
          ],
        );
        n++;
      } catch {
        /* non bloquant */
      }
    }
    return n;
  }

  /** Journalise une décision shadow (ex. enrichissement d'un match d'alerte). */
  async writeDecision(r: DecisionRow): Promise<void> {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_recommendation_decisions
           (user_id, context, lot_id, sale_id, match_id, score, rank, explanation_json, decision, source, shadow)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true)`,
        [
          r.userId, r.context, r.lotId ?? null, r.saleId ?? null, r.matchId ?? null,
          Math.round(r.score ?? 0), r.rank ?? null, JSON.stringify(r.explanation ?? []),
          r.decision ?? 'shadow_scored', r.source ?? null,
        ],
      );
    } catch {
      /* non bloquant */
    }
  }

  async audit(action: string, actorId: string | null, target: string | null, details: any): Promise<void> {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_recommendation_activation_audit (action, actor_id, target, details)
         VALUES ($1,$2,$3,$4)`,
        [action, actorId, target, JSON.stringify(details ?? {})],
      );
    } catch {
      /* non bloquant */
    }
  }
}
