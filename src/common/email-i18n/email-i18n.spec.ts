/**
 * PHASE 7 — Tests unitaires du moteur i18n des e-mails.
 * Couvre : normalisation de locale, résolution (explicite > persistée > fr),
 * rendu AR/EN de chaque template, préservation des variables/montants/liens,
 * direction (RTL/LTR) et absence de résidu français dans AR/EN.
 */
import { normalizeLocale, resolveEmailLocale } from './locale';
import { fmtAmount, money } from './layout';
import * as tpl from './templates';

describe('email-i18n / locale', () => {
  it('normalise les variantes vers fr/ar/en', () => {
    expect(normalizeLocale('ar')).toBe('ar');
    expect(normalizeLocale('ar-TN')).toBe('ar');
    expect(normalizeLocale('AR_tn')).toBe('ar');
    expect(normalizeLocale('en')).toBe('en');
    expect(normalizeLocale('en-US')).toBe('en');
    expect(normalizeLocale('fr')).toBe('fr');
    expect(normalizeLocale('fr-FR')).toBe('fr');
  });

  it('retombe sur fr pour vide/inconnu/null', () => {
    expect(normalizeLocale(null)).toBe('fr');
    expect(normalizeLocale(undefined)).toBe('fr');
    expect(normalizeLocale('')).toBe('fr');
    expect(normalizeLocale('zz')).toBe('fr');
    expect(normalizeLocale('de-DE')).toBe('fr');
  });

  it('résout explicite > persistée > fr (jamais la langue de l’admin)', () => {
    expect(resolveEmailLocale({ languageCode: 'ar' })).toBe('ar');
    expect(resolveEmailLocale({ language_code: 'en-US' })).toBe('en');
    expect(resolveEmailLocale(null)).toBe('fr');
    // explicite prioritaire sur la préférence persistée
    expect(resolveEmailLocale({ languageCode: 'ar' }, 'en')).toBe('en');
  });
});

describe('email-i18n / formatage des montants (indépendant de la langue)', () => {
  it('formate avec chiffres latins et 3 décimales, isolé LTR', () => {
    const f = fmtAmount(1234.5);
    expect(f).toMatch(/^1.234,500$/); // séparateur de milliers selon ICU (espace/espace fine)
    expect(money(1234.5)).toContain(`${f} TND`);
    expect(money(1234.5)).toContain('dir="ltr"');
  });
});

// Jeu de variables synthétiques commun.
const V = {
  outbid: { buyerName: 'Ali Ben Salah', buyerEmail: 'ali@test.local', lotTitle: 'Tracteur MF 240', lotId: 'lot-uuid-1', currentPrice: 17000 },
  highest: { buyerName: 'Ali', buyerEmail: 'ali@test.local', lotTitle: 'Tracteur MF 240', lotId: 'lot-uuid-1', amount: 18000, isFirstBid: false, reserveNotMet: true },
  alert: { buyerName: 'Ali', buyerEmail: 'ali@test.local', alertKeyword: 'tracteur', lotTitle: 'Tracteur MF 240', lotId: 'lot-uuid-1', price: 5000 },
  validation: { email: 'ali@test.local', name: 'Ali', code: '482913' },
  reset: { email: 'ali@test.local', name: 'Ali', token: 'TOK-abc123' },
  lead: { email: 'ali@test.local', name: 'Ali', token: 'TOK-xyz789' },
  won: { winnerEmail: 'ali@test.local', winnerName: 'Ali', lotTitle: 'Tracteur MF 240', lotId: 'lot-uuid-1', amount: 31332, deadlineStr: '12 novembre 2026' },
  pickup: { email: 'ali@test.local', name: 'Ali', lotTitle: 'Tracteur MF 240', lotNumber: 'L-12', code: 'A1B2C3', sellerName: 'STE X', sellerEmail: 's@test.local', sellerPhone: '+21620000000', sellerAddress: 'Zarzis' },
  sold: { sellerEmail: 's@test.local', sellerName: 'STE X', lotTitle: 'Tracteur MF 240', lotId: 'lot-uuid-1', amount: 31332, winnerName: 'Ali' },
  rnmBuyer: { buyerEmail: 'ali@test.local', buyerName: 'Ali', lotTitle: 'Tracteur MF 240', lotId: 'lot-uuid-1', amount: 9000 },
  rnmSeller: { sellerEmail: 's@test.local', sellerName: 'STE X', lotTitle: 'Tracteur MF 240', lotId: 'lot-uuid-1', amount: 9000, reserveStr: '12 000,000' },
  review: { buyerEmail: 'ali@test.local', buyerName: 'Ali', lotTitle: 'Tracteur MF 240', lotId: 'lot-uuid-1', sellerName: 'STE X', paymentId: 'pay-uuid-1' },
};

type Case = { name: string; run: (l: 'ar' | 'en') => tpl.RenderedEmail; text: string[]; amounts: number[] };
const CASES: Case[] = [
  { name: 'outbid', run: (l) => tpl.outbidEmail(l, V.outbid), text: ['Tracteur MF 240', '/lot/lot-uuid-1'], amounts: [17000] },
  { name: 'highestBidder', run: (l) => tpl.highestBidderEmail(l, V.highest), text: ['Tracteur MF 240'], amounts: [18000] },
  { name: 'alert', run: (l) => tpl.alertEmail(l, V.alert), text: ['tracteur', '/lot/lot-uuid-1'], amounts: [5000] },
  { name: 'validation', run: (l) => tpl.accountValidationEmail(l, V.validation), text: ['482913'], amounts: [] },
  { name: 'reset', run: (l) => tpl.passwordResetEmail(l, V.reset), text: ['TOK-abc123', '/reset-password?token='], amounts: [] },
  { name: 'lead', run: (l) => tpl.leadActivationEmail(l, V.lead), text: ['TOK-xyz789', '/reset-password?token='], amounts: [] },
  { name: 'lotWon', run: (l) => tpl.lotWonEmail(l, V.won), text: ['Tracteur MF 240', '/mes-achats', '12 novembre 2026'], amounts: [31332] },
  { name: 'pickup', run: (l) => tpl.pickupCodeEmail(l, V.pickup), text: ['A1B2C3', '+21620000000'], amounts: [] },
  { name: 'sellerSold', run: (l) => tpl.sellerLotSoldEmail(l, V.sold), text: ['Tracteur MF 240', 'Ali'], amounts: [31332] },
  { name: 'rnmBuyer', run: (l) => tpl.reserveNotMetBuyerEmail(l, V.rnmBuyer), text: ['Tracteur MF 240', '/catalogue'], amounts: [9000] },
  { name: 'rnmSeller', run: (l) => tpl.reserveNotMetSellerEmail(l, V.rnmSeller), text: ['Tracteur MF 240', '12 000,000'], amounts: [9000] },
  { name: 'review', run: (l) => tpl.sellerReviewRequestEmail(l, V.review), text: ['Tracteur MF 240', 'STE X', '?review=pay-uuid-1'], amounts: [] },
];

// Marqueurs FR qui NE DOIVENT PAS apparaître dans AR/EN.
const FRENCH_RESIDUAL = ['Bonjour', 'Enchérir', 'Réinitialiser', 'Félicitations', 'Votre enchère', 'meilleur enchérisseur', 'Prix de départ', 'Activer mon compte', 'Réserve non'];

describe('email-i18n / rendu des templates AR & EN', () => {
  for (const c of CASES) {
    describe(c.name, () => {
      it('AR : dir=rtl, lang=ar, variables & montants préservés, pas de résidu FR', () => {
        const r = c.run('ar');
        expect(r.subject && r.subject.length).toBeTruthy();
        expect(r.html).toContain('lang="ar"');
        expect(r.html).toContain('dir="rtl"');
        for (const needle of c.text) expect(r.html).toContain(needle);
        for (const a of c.amounts) expect(r.html).toContain(fmtAmount(a));
        for (const fr of FRENCH_RESIDUAL) expect(r.html).not.toContain(fr);
      });
      it('EN : dir=ltr, lang=en, variables & montants préservés, pas de résidu FR', () => {
        const r = c.run('en');
        expect(r.subject && r.subject.length).toBeTruthy();
        expect(r.html).toContain('lang="en"');
        expect(r.html).toContain('dir="ltr"');
        for (const needle of c.text) expect(r.html).toContain(needle);
        for (const a of c.amounts) expect(r.html).toContain(fmtAmount(a));
        for (const fr of FRENCH_RESIDUAL) expect(r.html).not.toContain(fr);
      });
      it('montants identiques AR vs EN (valeurs indépendantes de la langue)', () => {
        const ar = c.run('ar').html;
        const en = c.run('en').html;
        for (const a of c.amounts) {
          expect(ar).toContain(fmtAmount(a));
          expect(en).toContain(fmtAmount(a));
        }
      });
    });
  }
});
