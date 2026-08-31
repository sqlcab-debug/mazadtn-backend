import { DecisionInputs, Grade } from './decision.types';
export interface ChannelReco { channel: string; score: number; confidence: Grade; reasons: string[]; }
/**
 * Recommandation de canal DÉTERMINISTE (catégorie + type vendeur). SANS données provider :
 * on ne prétend jamais qu'un canal « bat » un autre sur des impressions inexistantes →
 * confidence bornée à MEDIUM. Explicable.
 */
export function recommendChannels(i: DecisionInputs): ChannelReco[] {
  const cat = (i.category || '').toLowerCase();
  const pro = i.sellerType === 'pro' || /btp|engin|industri|immob|agric/.test(cat);
  const base: Record<string, number> = { facebook: 60, instagram: 50, tiktok: 40, linkedin: 30, seo: 55, email: 45 };
  if (pro) { base.linkedin += 55; base.facebook += 10; base.seo += 10; base.tiktok -= 10; }
  else { base.instagram += 20; base.tiktok += 20; base.facebook += 10; }
  const reasons = [pro ? 'lot professionnel (B2B)' : 'lot grand public', 'aucune donnée provider → confiance limitée'];
  return Object.entries(base)
    .map(([channel, score]) => ({ channel, score: Math.max(0, Math.min(100, score)), confidence: 'MEDIUM' as Grade, reasons }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
}
