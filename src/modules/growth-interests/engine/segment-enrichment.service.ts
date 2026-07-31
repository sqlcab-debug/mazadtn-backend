import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as crypto from 'crypto';
import {
  ActivityLevel,
  INTEREST_SEGMENTS,
  INTEREST_SEGMENT_LABELS,
} from '../growth-interests.constants';

export interface ProfileFacts {
  topCategory: string | null;
  budgetBand: string | null;
  activityLevel: string;
  eventCount: number;
  behavior: Array<{ key: string; score_0_100: number }>;
  categories: Array<{ key: string; score_0_100: number }>;
}

/**
 * SegmentEnrichmentService — dérive des segments SHADOW du profil et alimente les
 * tables de segments existantes (growth_segments / growth_user_segments, G0.3).
 * Préfixe `interest.*` (aucune collision). Aucune action externe. Ne lève jamais.
 */
@Injectable()
export class SegmentEnrichmentService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private behaviorScore(behavior: ProfileFacts['behavior'], key: string): number {
    return Number(behavior.find((b) => b.key === key)?.score_0_100 ?? 0);
  }

  /** Calcule la liste des segments d'un profil (pure, testable). */
  computeSegments(facts: ProfileFacts, topCategoryName?: string | null): string[] {
    const out = new Set<string>();
    const payments = this.behaviorScore(facts.behavior, 'payments');
    const won = this.behaviorScore(facts.behavior, 'won');
    const bids = this.behaviorScore(facts.behavior, 'bids');

    // Activité
    if (facts.activityLevel === ActivityLevel.HIGH) out.add(INTEREST_SEGMENTS.VERY_ACTIVE);
    if (facts.activityLevel === ActivityLevel.LOW || facts.activityLevel === ActivityLevel.DORMANT) {
      out.add(INTEREST_SEGMENTS.LOW_ACTIVITY);
    }

    // Budget
    if (facts.budgetBand === '100k+' || facts.budgetBand === '20k-100k') out.add(INTEREST_SEGMENTS.HIGH_BUDGET);
    if (facts.budgetBand === '0-1k' || facts.budgetBand === '1k-5k') out.add(INTEREST_SEGMENTS.LOW_BUDGET);

    // Profil d'achat
    if (payments >= 60 || won >= 60) out.add(INTEREST_SEGMENTS.PRO_BUYER);
    else if (payments > 0 || won > 0) out.add(INTEREST_SEGMENTS.OCCASIONAL_BUYER);

    // Collectionneur : forte concentration sur une catégorie + activité soutenue
    const topCatScore = Number(facts.categories?.[0]?.score_0_100 ?? 0);
    const secondCatScore = Number(facts.categories?.[1]?.score_0_100 ?? 0);
    if (bids >= 40 && topCatScore >= 60 && topCatScore - secondCatScore >= 30) {
      out.add(INTEREST_SEGMENTS.COLLECTOR);
    }

    // Spécialiste par domaine (dérivé du nom de la catégorie dominante)
    const spec = this.specialistOf(topCategoryName);
    if (spec) out.add(spec);

    return Array.from(out);
  }

  private specialistOf(name?: string | null): string | null {
    if (!name) return null;
    const n = name.toLowerCase();
    if (/(auto|voiture|véhicule|vehicule|moto|camion)/.test(n)) return INTEREST_SEGMENTS.SPECIALIST_AUTO;
    if (/(immobil|terrain|appartement|villa|maison|foncier)/.test(n)) return INTEREST_SEGMENTS.SPECIALIST_REALESTATE;
    if (/(industr|machine|équipement|equipement|usine)/.test(n)) return INTEREST_SEGMENTS.SPECIALIST_INDUSTRY;
    if (/(informatique|ordinateur|pc|serveur|matériel info|materiel info|électronique|electronique)/.test(n)) {
      return INTEREST_SEGMENTS.SPECIALIST_IT;
    }
    return null;
  }

  private async categoryName(categoryId: string | null): Promise<string | null> {
    if (!categoryId) return null;
    try {
      const rows = await this.ds.query(
        `SELECT COALESCE(name_fr, name, '') AS name FROM mazadtn.categories WHERE id=$1 LIMIT 1`,
        [categoryId],
      );
      return rows?.[0]?.name ?? null;
    } catch {
      return null;
    }
  }

  /** Enrichit les segments d'un utilisateur (SHADOW). */
  async enrich(userId: string, facts: ProfileFacts): Promise<string[]> {
    try {
      const catName = await this.categoryName(facts.topCategory);
      const segments = this.computeSegments(facts, catName);
      const runId = crypto.randomUUID();

      // Alimente growth_user_segments : on retire les interest.* de cet utilisateur puis on réinsère.
      await this.ds.query(
        `DELETE FROM mazadtn.growth_user_segments WHERE user_id=$1 AND segment_key LIKE 'interest.%'`,
        [userId],
      );
      for (const key of segments) {
        await this.ds.query(
          `INSERT INTO mazadtn.growth_user_segments (segment_key, user_id, run_id) VALUES ($1,$2,$3)`,
          [key, userId, runId],
        );
        // Définition de segment (idempotent, mode shadow).
        await this.ds.query(
          `INSERT INTO mazadtn.growth_segments (key, label, mode, is_active)
           VALUES ($1,$2,'shadow',true)
           ON CONFLICT (key) DO UPDATE SET label=EXCLUDED.label`,
          [key, INTEREST_SEGMENT_LABELS[key] ?? key],
        );
      }

      // Reporte dans le profil d'intérêt.
      await this.ds.query(
        `UPDATE mazadtn.growth_interest_profiles SET segments=$2, updated_at=NOW() WHERE user_id=$1`,
        [userId, JSON.stringify(segments)],
      );

      await this.ds.query(
        `INSERT INTO mazadtn.growth_interest_audit (action, actor_id, target, details)
         VALUES ('segments_enriched', $1, $1, $2)`,
        [userId, JSON.stringify({ segments, runId })],
      );
      return segments;
    } catch {
      return [];
    }
  }
}
