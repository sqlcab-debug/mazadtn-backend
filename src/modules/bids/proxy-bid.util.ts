/**
 * Moteur d'ENCHÈRE AUTOMATIQUE (proxy) — logique PURE, testable sans base.
 *
 * Modèle (style eBay), en PRÉSERVANT le comportement des enchères MANUELLES :
 *  - Une enchère MANUELLE reste posée au **montant saisi** (comportement historique).
 *  - Une enchère PROXY définit un **plafond (max)** : le système ne mise que le
 *    **minimum nécessaire** pour mener, et **contre-enchérit automatiquement**
 *    jusqu'à ce plafond quand quelqu'un tente de dépasser.
 *
 * Chaque « meneur » possède un plafond caché :
 *  - meneur manuel  → plafond = son montant (= prix courant) ;
 *  - meneur proxy   → plafond = `max_proxy_amount` (≥ prix courant).
 *
 * Résolution d'un duel entre le meneur en place (incumbent, plafond Lmax) et
 * l'arrivant (incoming, plafond Imax) :
 *  - Imax >  Lmax → l'arrivant gagne. Prix = min(Imax, Lmax + pas)  [proxy]
 *                   ou = son montant saisi [manuel]. L'ancien meneur est dépassé.
 *  - Imax <= Lmax → le meneur tient. Contre-enchère auto à min(Lmax, Imax + pas)
 *                   (si > prix courant). L'arrivant est immédiatement dépassé.
 *                   Égalité (Imax == Lmax) → le meneur (antérieur) l'emporte.
 *
 * Le prix final n'excède JAMAIS le plafond du gagnant, et reste > au prix courant.
 */

export interface ProxyIncumbent {
  bidderId: string;
  /** Plafond du meneur en place (max_proxy_amount, ou son montant si manuel). */
  max: number;
}

export interface ProxyIncoming {
  bidderId: string;
  isProxy: boolean;
  /** Montant saisi (enchère manuelle) OU montant envoyé pour un proxy. */
  amount: number;
  /** Plafond proxy (si isProxy). */
  max: number | null;
}

export interface ProxyResolveInput {
  hasNoBids: boolean;
  startingPrice: number;
  currentPrice: number;
  increment: number;
  incumbent: ProxyIncumbent | null;
  incoming: ProxyIncoming;
}

export interface ProxyCounter {
  bidderId: string;
  amount: number;
  max: number;
}

export interface ProxyResolveOutput {
  /** Montant à enregistrer pour l'enchère de l'arrivant. */
  incomingAmount: number;
  /** Statut de l'enchère de l'arrivant. */
  incomingStatus: 'winning' | 'outbid';
  /** max_proxy_amount à stocker sur l'enchère de l'arrivant (null si manuel). */
  incomingMax: number | null;
  /** Contre-enchère automatique du meneur (le cas échéant). */
  counter: ProxyCounter | null;
  /** Prix courant du lot après résolution. */
  finalPrice: number;
  /** Gagnant final (meneur du lot). */
  finalWinnerBidderId: string;
  /** Enchérisseur dépassé, à notifier (ou null). */
  outbidBidderId: string | null;
}

function round3(n: number): number {
  return Math.round(Number(n) * 1000) / 1000;
}

export function resolveProxyBid(input: ProxyResolveInput): ProxyResolveOutput {
  const inc = input.increment > 0 ? input.increment : 1;
  const I = input.incoming;
  const Imax = I.isProxy ? Number(I.max) : Number(I.amount);
  const incomingMax = I.isProxy ? round3(Imax) : null;

  // ── Première enchère (aucun meneur) ──
  if (!input.incumbent) {
    // Manuel : posé au montant saisi. Proxy : ouvre au minimum (prix de départ).
    const price = round3(I.isProxy ? input.startingPrice : I.amount);
    return {
      incomingAmount: price,
      incomingStatus: 'winning',
      incomingMax,
      counter: null,
      finalPrice: price,
      finalWinnerBidderId: I.bidderId,
      outbidBidderId: null,
    };
  }

  const L = input.incumbent;
  const Lmax = Number(L.max);

  // ── L'arrivant dépasse le plafond du meneur → l'arrivant gagne ──
  if (Imax > Lmax) {
    // Proxy : ne paie que le minimum nécessaire. Manuel : paie son montant saisi.
    const price = round3(I.isProxy ? Math.min(Imax, Lmax + inc) : I.amount);
    return {
      incomingAmount: price,
      incomingStatus: 'winning',
      incomingMax,
      counter: null,
      finalPrice: price,
      finalWinnerBidderId: I.bidderId,
      outbidBidderId: L.bidderId,
    };
  }

  // ── Imax <= Lmax : le meneur tient (contre-enchère auto si le prix monte) ──
  const counterPrice = round3(Math.min(Lmax, Imax + inc));
  const incomingAmt = round3(I.isProxy ? Imax : I.amount);

  if (counterPrice > input.currentPrice) {
    return {
      incomingAmount: incomingAmt,
      incomingStatus: 'outbid',
      incomingMax,
      counter: { bidderId: L.bidderId, amount: counterPrice, max: round3(Lmax) },
      finalPrice: counterPrice,
      finalWinnerBidderId: L.bidderId,
      outbidBidderId: I.bidderId,
    };
  }

  // Le meneur est déjà assez haut : pas de changement de prix, pas de contre-enchère.
  return {
    incomingAmount: incomingAmt,
    incomingStatus: 'outbid',
    incomingMax,
    counter: null,
    finalPrice: round3(input.currentPrice),
    finalWinnerBidderId: L.bidderId,
    outbidBidderId: I.bidderId,
  };
}
