/**
 * Phase 1 — Validation applicative POST-génération. Une sortie invalide → status INVALID,
 * jamais APPROVED automatiquement. Détecte : vide, contact perso injecté, URL externe,
 * prix incompatible, claims non vérifiés (garantie/certification absentes du lot).
 */
import { SafeLotMarketingContext } from '../ai-provider/ai-provider.types';

export interface PolicyResult {
  valid: boolean;
  issues: string[];
}

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const PHONE = /(?:\+?\d[\s.-]?){8,}/;
const EXT_URL = /https?:\/\/(?!(?:www\.)?mazadtn\.com)/i;

export function validateContentPolicy(
  content: unknown,
  ctx: SafeLotMarketingContext,
): PolicyResult {
  const issues: string[] = [];
  const s = JSON.stringify(content ?? '');
  const text = s.toLowerCase();

  if (!content || s === '{}' || s === '""' || s.trim().length < 5) {
    return { valid: false, issues: ['contenu vide'] };
  }
  if (EMAIL.test(s)) issues.push('email personnel injecté');
  if (PHONE.test(s.replace(/[{}[\]",:]/g, ' '))) issues.push('numéro de téléphone injecté');
  if (EXT_URL.test(s)) issues.push('URL externe non autorisée');

  // Claims non vérifiés
  const descHas = (w: string) => (ctx.description || '').toLowerCase().includes(w);
  if ((text.includes('garantie') || text.includes('warranty') || text.includes('ضمان')) && !descHas('garantie') && !descHas('ضمان')) {
    issues.push('claim garantie non vérifié');
  }
  if ((text.includes('certifi') || text.includes('شهادة')) && !descHas('certifi') && !descHas('شهادة')) {
    issues.push('claim certification non vérifié');
  }

  // Prix incompatible : uniquement si le contenu MENTIONNE explicitement un prix/devise
  // (sinon un simple nombre comme une année dans le titre déclencherait un faux positif).
  const mentionsPrice = /(prix|price|tnd|dinar|\bdt\b|€|السعر|دينار)/i.test(s);
  if (ctx.startingPrice != null && mentionsPrice) {
    const nums = (s.match(/\d[\d\s.,]{2,}/g) || [])
      .map((n) => Number(n.replace(/[\s.,]/g, '')))
      .filter((n) => !isNaN(n) && n >= 100)
      .filter((n) => !(n >= 1900 && n <= 2100)); // exclut les années
    const allowed = new Set([ctx.startingPrice, ctx.reservePrice].filter((x) => x != null) as number[]);
    const suspicious = nums.some((n) => n >= 1000 && !allowed.has(n) && !allowed.has(Math.round(n / 1000)));
    if (suspicious) issues.push('prix potentiellement incompatible avec le lot');
  }

  return { valid: issues.length === 0, issues };
}
