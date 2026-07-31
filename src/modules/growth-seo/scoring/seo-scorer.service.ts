import { Injectable } from '@nestjs/common';
import { SeoParams } from '../weights.service';

const DAY_MS = 86_400_000;

/** Faits SEO d'une entité (agrégés depuis le catalogue + Interest Graph). */
export interface SeoFacts {
  bidCount: number;
  viewCount: number;
  lotCount: number;         // volume de lots actifs
  interestUsers: number;    // utilisateurs intéressés (Interest Graph)
  freshestLotMs: number | null; // récence du lot le plus récent
  hasPayments: boolean;     // performance (conversion)
  completeness: number;     // 0..1 (meta + jsonld présents)
  nowMs: number;
}

export interface SeoExplanationItem {
  component: string;
  points: number;
  detail?: string;
}

export interface SeoScoreResult {
  score: number;
  explanation: SeoExplanationItem[];
}

/**
 * SeoScorerService — SEO Score 0→100, PUR, EXPLICABLE, REPRODUCTIBLE. Somme pondérée de
 * composants (popularité, intérêt, volume, visites, enchères, fraîcheur, performance,
 * complétude). Poids configurables (aucun hard-code). Aucune IA.
 */
@Injectable()
export class SeoScorerService {
  score(f: SeoFacts, p: SeoParams): SeoScoreResult {
    const w = (k: string) => p.weights[`weight.${k}`] ?? 0;
    const items: SeoExplanationItem[] = [];
    let total = 0;
    const add = (component: string, value: number, detail?: string) => {
      const v = Math.max(0, Math.min(1, value));
      const points = Math.round(w(component) * v);
      if (points > 0) { items.push({ component, points, detail }); total += points; }
    };

    add('popularity', (f.bidCount * 2 + f.viewCount / 10) / Math.max(1, p.popularityNorm),
      `${f.bidCount} enchères, ${f.viewCount} vues`);
    add('interest', f.interestUsers / Math.max(1, p.interestNorm), `${f.interestUsers} intéressés`);
    add('volume', f.lotCount / Math.max(1, p.volumeNorm), `${f.lotCount} lots actifs`);
    add('visits', f.viewCount / Math.max(1, p.popularityNorm), `${f.viewCount} vues`);
    add('bids', f.bidCount / Math.max(1, p.volumeNorm), `${f.bidCount} enchères`);
    if (f.freshestLotMs != null) {
      const ageDays = Math.max(0, (f.nowMs - f.freshestLotMs) / DAY_MS);
      add('freshness', Math.exp(-ageDays / Math.max(1, p.freshnessTauDays)), `récence ${Math.round(ageDays)} j`);
    }
    add('performance', f.hasPayments ? 1 : 0.3, f.hasPayments ? 'conversions observées' : 'peu de conversions');
    add('completeness', f.completeness, `complétude SEO ${Math.round(f.completeness * 100)}%`);

    return { score: Math.max(0, Math.min(100, total)), explanation: items.sort((a, b) => b.points - a.points) };
  }
}
