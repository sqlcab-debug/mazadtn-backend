/**
 * Phase 1 — Marketing Readiness Score : DÉTERMINISTE, EXPLICABLE, reproductible.
 * Calculé par le CODE (jamais un jugement LLM opaque). Pondérations centralisées.
 * `engagement` = N/A (exclu, renormalisé) si aucun signal — jamais 0 faussement négatif.
 */
import { SafeLotMarketingContext } from '../ai-provider/ai-provider.types';

export const READINESS_WEIGHTS = {
  content: 25, images: 20, pricing: 15, timing: 10,
  seo: 10, audience: 10, engagement: 5, tracking: 5,
} as const;

export interface ReadinessResult {
  overallScore: number; // 0-100 (déterministe)
  dimensions: Record<string, number | 'N/A'>;
  reasons: string[];
  blockingIssues: string[];
  recommendedActions: string[];
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function computeReadiness(
  c: SafeLotMarketingContext,
  nowMs: number = 0,
): ReadinessResult {
  const reasons: string[] = [];
  const blocking: string[] = [];
  const actions: string[] = [];
  const dim: Record<string, number | 'N/A'> = {};

  // Content completeness
  let content = 0;
  if (c.hasTitle) content += 25; else blocking.push('Titre manquant');
  const descLen = (c.description || '').length;
  if (descLen >= 200) content += 30;
  else if (descLen >= 60) { content += 15; actions.push('Enrichir la description'); }
  else { actions.push('Ajouter une description détaillée'); reasons.push('Description trop courte'); }
  if (c.brand) content += 15; else actions.push('Renseigner la marque');
  if (c.model) content += 15; else actions.push('Renseigner le modèle');
  if (c.year != null) content += 10; else actions.push("Renseigner l'année");
  if (c.condition) content += 5;
  dim.content = clamp(content);

  // Images
  const img = c.imageCount;
  dim.images = img >= 5 ? 100 : img >= 3 ? 75 : img >= 1 ? 40 : 0;
  if (img < 3) { reasons.push(`Photos insuffisantes (${img})`); actions.push('Ajouter des photos (≥3)'); }
  if (img === 0) blocking.push('Aucune photo');

  // Pricing
  let pricing = 0;
  if (c.startingPrice != null) pricing += 80; else { blocking.push('Prix de départ absent'); }
  if (c.reservePrice != null) pricing += 20;
  dim.pricing = clamp(pricing);

  // Timing
  let timing = 40;
  if (c.auctionEnd) {
    const end = Date.parse(c.auctionEnd);
    if (!isNaN(end)) timing = nowMs && end < nowMs ? 30 : 100;
    else timing = 60;
  } else actions.push('Définir les dates de vente');
  dim.timing = clamp(timing);

  // SEO
  let seo = 0;
  if (c.hasTitle) seo += 40;
  if (c.category) seo += 30;
  if (descLen >= 60) seo += 30;
  dim.seo = clamp(seo);

  // Audience clarity
  let aud = 0;
  if (c.category) aud += 50;
  if (c.subcategory) aud += 25;
  if (c.sellerType) aud += 25;
  dim.audience = clamp(aud);
  if (aud < 50) actions.push('Préciser la catégorie / le type de vendeur');

  // Engagement — N/A si aucun signal (honnête, jamais 0 négatif)
  const totalSignals = c.viewCount + c.bidCount + c.favoriteCount;
  if (totalSignals === 0) {
    dim.engagement = 'N/A';
    reasons.push('Signaux d’engagement insuffisants (N/A)');
  } else {
    let eng = Math.min(60, c.viewCount) + Math.min(30, c.bidCount * 6) + Math.min(10, c.favoriteCount * 2);
    dim.engagement = clamp(eng);
  }

  // Tracking readiness (données de suivi qui remontent)
  dim.tracking = c.viewCount > 0 ? 100 : 50;

  // Score global pondéré (renormalise si une dimension est N/A)
  let sum = 0, wsum = 0;
  for (const [k, w] of Object.entries(READINESS_WEIGHTS)) {
    const v = dim[k];
    if (v === 'N/A' || v == null) continue;
    sum += (v as number) * w; wsum += w;
  }
  const overallScore = wsum ? clamp(sum / wsum) : 0;

  if (dim.content >= 80 && (dim.images as number) >= 75) reasons.push('Lot bien renseigné');
  return { overallScore, dimensions: dim, reasons, blockingIssues: blocking, recommendedActions: actions };
}
