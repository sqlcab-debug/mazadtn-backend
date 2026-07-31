import { Injectable } from '@nestjs/common';
import {
  ACTIVITY_VALUE,
  COMPONENT_LABELS,
  ScoreComponent,
  SPECIALIST_KEYWORDS,
} from '../growth-recommendations.constants';
import { priceBand } from '../../growth-interests/growth-interests.constants';
import {
  ExplanationItem,
  LotCandidate,
  RecommendationScorer,
  ScoredRecommendation,
  ScorerParams,
  UserContext,
} from './recommendation-scorer.interface';

const DAY_MS = 86_400_000;

/**
 * HeuristicScorer — moteur de scoring PAR DÉFAUT : somme linéaire pondérée, 100 %
 * EXPLICABLE et REPRODUCTIBLE. Aucune IA, aucun apprentissage opaque. Chaque composant
 * contribue `points = poids × valeur∈[0,1]` ; le score total est capé à 100 et
 * accompagné du détail des contributions. PUR (aucune I/O). Implémente
 * `RecommendationScorer` → remplaçable par un scorer ML sans casser l'API.
 */
@Injectable()
export class HeuristicScorer implements RecommendationScorer {
  readonly name = 'heuristic-v1';

  score(lot: LotCandidate, ctx: UserContext, params: ScorerParams): ScoredRecommendation {
    const w = (c: ScoreComponent) => params.weights[`weight.${c}`] ?? 0;
    const items: ExplanationItem[] = [];
    let total = 0;

    const add = (component: ScoreComponent, value: number, detail?: string) => {
      const v = Math.max(0, Math.min(1, value));
      const points = Math.round(w(component) * v);
      if (points > 0) {
        items.push({ component, label: COMPONENT_LABELS[component], points, detail });
        total += points;
      }
    };

    // Intérêts (Interest Graph) — valeurs déjà 0..100.
    add(ScoreComponent.CATEGORY, (ctx.categoryScores[lot.categoryId ?? ''] ?? 0) / 100,
      lot.categoryId ? `intérêt catégorie ${Math.round(ctx.categoryScores[lot.categoryId] ?? 0)}/100` : undefined);
    add(ScoreComponent.SELLER, (ctx.sellerScores[lot.sellerId ?? ''] ?? 0) / 100,
      lot.sellerId ? `vendeur suivi` : undefined);
    add(ScoreComponent.REGION, (ctx.regionScores[lot.region ?? ''] ?? 0) / 100,
      lot.region ? `région ${lot.region}` : undefined);
    const band = priceBand(lot.price);
    add(ScoreComponent.PRICE, band ? (ctx.priceScores[band] ?? 0) / 100 : 0,
      band ? `budget ${band}` : undefined);

    // Fraîcheur du lot (décroissance exponentielle).
    if (lot.lotCreatedAtMs != null) {
      const ageDays = Math.max(0, (params.nowMs - lot.lotCreatedAtMs) / DAY_MS);
      add(ScoreComponent.RECENCY, Math.exp(-ageDays / Math.max(1, params.recencyTauDays)),
        `mis en ligne il y a ${Math.round(ageDays)} j`);
    }

    // Popularité (enchères + vues).
    const pop = (lot.bidCount * 2 + lot.viewCount / 10) / Math.max(1, params.popularityNorm);
    add(ScoreComponent.POPULARITY, pop, `${lot.bidCount} enchère(s), ${lot.viewCount} vue(s)`);

    // Activité de l'utilisateur.
    add(ScoreComponent.ACTIVITY, ACTIVITY_VALUE[ctx.activityLevel] ?? 0.3, `profil ${ctx.activityLevel}`);

    // Fraîcheur de la vente.
    if (lot.saleStartsAtMs != null) {
      const ageDays = Math.max(0, (params.nowMs - lot.saleStartsAtMs) / DAY_MS);
      add(ScoreComponent.SALE_FRESHNESS, Math.exp(-ageDays / Math.max(1, params.saleFreshnessTauDays)),
        `vente démarrée il y a ${Math.round(ageDays)} j`);
    }

    // Disponibilité.
    const available = this.availability(lot, params.nowMs);
    add(ScoreComponent.AVAILABILITY, available, available >= 1 ? 'en cours' : available > 0 ? 'à venir' : 'clôturé');

    // Adéquation segment.
    add(ScoreComponent.SEGMENT, this.segmentFit(lot, ctx), this.segmentDetail(lot, ctx));

    return {
      lotId: lot.lotId,
      saleId: lot.saleId,
      score: Math.max(0, Math.min(100, total)),
      explanation: items.sort((a, b) => b.points - a.points),
    };
  }

  private availability(lot: LotCandidate, nowMs: number): number {
    const st = String(lot.status ?? '').toLowerCase();
    const notEnded = lot.endsAtMs == null || lot.endsAtMs > nowMs;
    if (st === 'active' && notEnded) return 1;
    if (st === 'upcoming') return 0.7;
    return 0;
  }

  private segmentFit(lot: LotCandidate, ctx: UserContext): number {
    if (!ctx.segments?.length) return 0.3;
    const name = lot.categoryName ?? '';
    for (const seg of ctx.segments) {
      const rx = SPECIALIST_KEYWORDS[seg];
      if (rx && rx.test(name)) return 1;
    }
    return 0.4; // a des segments mais pas de correspondance spécialiste directe
  }

  private segmentDetail(lot: LotCandidate, ctx: UserContext): string | undefined {
    if (!ctx.segments?.length) return undefined;
    const name = lot.categoryName ?? '';
    const match = ctx.segments.find((s) => SPECIALIST_KEYWORDS[s]?.test(name));
    return match ? `segment ${match}` : `segments actifs`;
  }
}
