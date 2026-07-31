import { Injectable } from '@nestjs/common';

/**
 * InterestDecayService — décroissance temporelle PURE (aucune I/O).
 *
 * Modèle demi-vie : un signal perd la moitié de son poids toutes `halfLifeDays`.
 *   facteur(ageJours) = 0.5 ^ (ageJours / halfLifeDays)
 * Score borné 0→100 par saturation : 100·(1 − e^(−score/K)) (monotone, borné, sans coupure).
 * Déterministe → scores reproductibles pour un même flux d'événements + mêmes paramètres.
 */
@Injectable()
export class InterestDecayService {
  private static readonly DAY_MS = 86_400_000;

  /** Facteur de décroissance sur une durée en jours. */
  decayFactor(ageDays: number, halfLifeDays: number): number {
    if (!(halfLifeDays > 0)) return 1;
    const a = Math.max(0, ageDays);
    return Math.pow(0.5, a / halfLifeDays);
  }

  /** Applique la décroissance à un score entre deux instants (ms epoch). */
  applyDecay(score: number, lastAtMs: number | null, nowMs: number, halfLifeDays: number): number {
    if (lastAtMs == null) return score;
    const ageDays = (nowMs - lastAtMs) / InterestDecayService.DAY_MS;
    return score * this.decayFactor(ageDays, halfLifeDays);
  }

  /**
   * Mise à jour incrémentale (running EWMA-décroissant) :
   *   score' = décroissance(score, Δt) + poids·confiance
   * Identique au repli des événements dans l'ordre (reproductibilité recalc == incrémental).
   */
  accumulate(
    prevScore: number,
    prevAtMs: number | null,
    eventAtMs: number,
    weight: number,
    confidence: number,
    halfLifeDays: number,
  ): number {
    const decayed = this.applyDecay(prevScore, prevAtMs, eventAtMs, halfLifeDays);
    return decayed + weight * confidence;
  }

  /** Normalisation bornée 0→100 (saturation douce). */
  normalize0100(score: number, saturationK: number): number {
    const k = saturationK > 0 ? saturationK : 50;
    const v = 100 * (1 - Math.exp(-Math.max(0, score) / k));
    return Math.max(0, Math.min(100, Math.round(v)));
  }
}
