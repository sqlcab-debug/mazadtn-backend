import { resolveProxyBid, ProxyResolveInput } from './proxy-bid.util';

const base = (over: Partial<ProxyResolveInput>): ProxyResolveInput => ({
  hasNoBids: false,
  startingPrice: 100,
  currentPrice: 100,
  increment: 10,
  incumbent: null,
  incoming: { bidderId: 'N', isProxy: false, amount: 0, max: null },
  ...over,
});

describe('resolveProxyBid', () => {
  // ── Première enchère ──
  it('première enchère manuelle → posée au montant saisi', () => {
    const r = resolveProxyBid(base({ hasNoBids: true, incumbent: null, incoming: { bidderId: 'N', isProxy: false, amount: 150, max: null } }));
    expect(r.incomingStatus).toBe('winning');
    expect(r.incomingAmount).toBe(150);
    expect(r.finalPrice).toBe(150);
    expect(r.incomingMax).toBeNull();
    expect(r.counter).toBeNull();
  });

  it('première enchère PROXY → ouvre au prix de départ, stocke le plafond', () => {
    const r = resolveProxyBid(base({ hasNoBids: true, startingPrice: 100, incumbent: null, incoming: { bidderId: 'N', isProxy: true, amount: 500, max: 500 } }));
    expect(r.incomingStatus).toBe('winning');
    expect(r.incomingAmount).toBe(100);          // ne mise QUE le minimum
    expect(r.incomingMax).toBe(500);             // plafond stocké
    expect(r.finalPrice).toBe(100);
  });

  // ── Proxy arrivant bat un meneur manuel ──
  it('PROXY arrivant (max 500) vs meneur manuel (100) → mène au minimum (110)', () => {
    const r = resolveProxyBid(base({ currentPrice: 100, increment: 10, incumbent: { bidderId: 'L', max: 100 }, incoming: { bidderId: 'N', isProxy: true, amount: 500, max: 500 } }));
    expect(r.finalWinnerBidderId).toBe('N');
    expect(r.incomingAmount).toBe(110);          // 100 + pas, pas 500
    expect(r.incomingMax).toBe(500);
    expect(r.outbidBidderId).toBe('L');
    expect(r.counter).toBeNull();
  });

  // ── Duel de deux proxys ──
  it('duel proxy : arrivant max 500 > meneur max 300 → arrivant gagne à 310', () => {
    const r = resolveProxyBid(base({ currentPrice: 150, increment: 10, incumbent: { bidderId: 'L', max: 300 }, incoming: { bidderId: 'N', isProxy: true, amount: 500, max: 500 } }));
    expect(r.finalWinnerBidderId).toBe('N');
    expect(r.finalPrice).toBe(310);              // min(500, 300+10)
    expect(r.outbidBidderId).toBe('L');
  });

  it('duel proxy : arrivant max 250 < meneur max 300 → meneur tient, contre-enchère à 260', () => {
    const r = resolveProxyBid(base({ currentPrice: 150, increment: 10, incumbent: { bidderId: 'L', max: 300 }, incoming: { bidderId: 'N', isProxy: true, amount: 250, max: 250 } }));
    expect(r.finalWinnerBidderId).toBe('L');
    expect(r.incomingStatus).toBe('outbid');
    expect(r.counter).not.toBeNull();
    expect(r.counter!.bidderId).toBe('L');
    expect(r.counter!.amount).toBe(260);         // min(300, 250+10)
    expect(r.finalPrice).toBe(260);
    expect(r.outbidBidderId).toBe('N');
  });

  it('duel proxy : égalité des plafonds (300 == 300) → meneur (antérieur) l\'emporte à 300', () => {
    const r = resolveProxyBid(base({ currentPrice: 150, increment: 10, incumbent: { bidderId: 'L', max: 300 }, incoming: { bidderId: 'N', isProxy: true, amount: 300, max: 300 } }));
    expect(r.finalWinnerBidderId).toBe('L');
    expect(r.finalPrice).toBe(300);              // min(300, 300+10)=300
    expect(r.outbidBidderId).toBe('N');
  });

  // ── Enchère manuelle contre un proxy en place ──
  it('MANUEL (120) contre proxy en place (max 300) → manuel dépassé, contre-enchère à 130', () => {
    const r = resolveProxyBid(base({ currentPrice: 110, increment: 10, incumbent: { bidderId: 'L', max: 300 }, incoming: { bidderId: 'N', isProxy: false, amount: 120, max: null } }));
    expect(r.finalWinnerBidderId).toBe('L');
    expect(r.incomingStatus).toBe('outbid');
    expect(r.incomingAmount).toBe(120);          // le manuel est enregistré à son montant
    expect(r.counter!.amount).toBe(130);         // 120 + pas
    expect(r.finalPrice).toBe(130);
  });

  it('MANUEL (400) au-dessus du plafond proxy (300) → le manuel gagne à son montant (400)', () => {
    const r = resolveProxyBid(base({ currentPrice: 110, increment: 10, incumbent: { bidderId: 'L', max: 300 }, incoming: { bidderId: 'N', isProxy: false, amount: 400, max: null } }));
    expect(r.finalWinnerBidderId).toBe('N');
    expect(r.incomingAmount).toBe(400);          // manuel = montant saisi
    expect(r.finalPrice).toBe(400);
    expect(r.outbidBidderId).toBe('L');
    expect(r.counter).toBeNull();
  });

  // ── Pas de changement de prix ──
  it('proxy trop faible alors que le meneur est déjà à son max → pas de contre-enchère, prix inchangé', () => {
    // meneur à 300 (== max), arrivant max 305 < ... en fait 305>300 → arrivant gagne ; testons 300 exact
    const r = resolveProxyBid(base({ currentPrice: 300, increment: 10, incumbent: { bidderId: 'L', max: 300 }, incoming: { bidderId: 'N', isProxy: true, amount: 300, max: 300 } }));
    expect(r.finalWinnerBidderId).toBe('L');
    expect(r.counter).toBeNull();
    expect(r.finalPrice).toBe(300);              // inchangé
    expect(r.outbidBidderId).toBe('N');
  });

  // ── Le prix ne dépasse jamais le plafond du gagnant ──
  it('le prix final ne dépasse jamais le plafond du gagnant', () => {
    const r = resolveProxyBid(base({ currentPrice: 100, increment: 100, incumbent: { bidderId: 'L', max: 100 }, incoming: { bidderId: 'N', isProxy: true, amount: 150, max: 150 } }));
    // min(150, 100+100=200) = 150 = plafond de N
    expect(r.finalPrice).toBe(150);
    expect(r.finalPrice).toBeLessThanOrEqual(150);
  });

  it('pas d\'incrément défini (0) → utilise un pas de 1', () => {
    const r = resolveProxyBid(base({ currentPrice: 100, increment: 0, incumbent: { bidderId: 'L', max: 100 }, incoming: { bidderId: 'N', isProxy: true, amount: 500, max: 500 } }));
    expect(r.incomingAmount).toBe(101);          // 100 + 1
  });
});
