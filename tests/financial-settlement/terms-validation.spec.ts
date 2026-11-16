import {
  FinancialSettlementService,
  validateSaleFinancialTerms,
  resolveCreateTerms,
  hasAnyFinancialInput,
  FINANCIAL_BOUNDS,
} from '../../src/modules/financial-settlement/financial-settlement.service';

/**
 * Sprint F0.1 — Tests unitaires du câblage DTO/validation des paramètres financiers.
 *
 * Couvre :
 *  - Commission plateforme (MazadTN) : 5 % / 0 % / 20 % acceptés ; > 20 % rejeté ; négatif rejeté.
 *  - Forfait huissier 500 TTC (vente volontaire) : accepté, type résolu FIXED_TTC.
 *  - Commission huissier % : 10 / 20 / 30 acceptés ; > 30 rejeté ; > 20 sans justification rejeté.
 *  - Cohérence type ↔ champ, champ requis manquant.
 *  - Résolution rôle (vendeur/admin = volontaire, huissier = BAILIFF_CREATED).
 */
describe('F0.1 — validateSaleFinancialTerms (commission plateforme)', () => {
  it.each([0, 5, 10, 20])('accepte la commission plateforme %i %%', (pct) => {
    expect(() =>
      validateSaleFinancialTerms({ platformCommissionPercent: pct }),
    ).not.toThrow();
  });

  it('utilise le défaut 5 % quand non fournie (passe)', () => {
    expect(FINANCIAL_BOUNDS.PLATFORM_PERCENT_DEFAULT).toBe(5);
    expect(() => validateSaleFinancialTerms({})).not.toThrow();
  });

  it('rejette une commission plateforme > 20 %', () => {
    expect(() =>
      validateSaleFinancialTerms({ platformCommissionPercent: 20.001 }),
    ).toThrow(/20 %/);
    expect(() =>
      validateSaleFinancialTerms({ platformCommissionPercent: 25 }),
    ).toThrow(/dépasser 20 %/);
  });

  it('rejette une commission plateforme négative', () => {
    expect(() =>
      validateSaleFinancialTerms({ platformCommissionPercent: -1 }),
    ).toThrow(/négative/);
  });
});

describe('F0.1 — validateSaleFinancialTerms (forfait huissier — vente volontaire)', () => {
  it('accepte un forfait huissier 500 TTC (FIXED_TTC)', () => {
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'FIXED_TTC',
        bailiffCommissionFixedTtc: 500,
      }),
    ).not.toThrow();
  });

  it('accepte un forfait 0 (FIXED_TTC)', () => {
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'FIXED_TTC',
        bailiffCommissionFixedTtc: 0,
      }),
    ).not.toThrow();
  });

  it('rejette un forfait négatif', () => {
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'FIXED_TTC',
        bailiffCommissionFixedTtc: -10,
      }),
    ).toThrow(/négatif/);
  });

  it('rejette FIXED_TTC sans forfait (champ requis manquant)', () => {
    expect(() =>
      validateSaleFinancialTerms({ bailiffCommissionType: 'FIXED_TTC' }),
    ).toThrow(/Forfait huissier manquant/);
  });

  it('rejette FIXED_TTC avec pourcentage simultané (type incohérent)', () => {
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'FIXED_TTC',
        bailiffCommissionFixedTtc: 500,
        bailiffCommissionPercent: 10,
      }),
    ).toThrow(/incohérent/);
  });
});

describe('F0.1 — validateSaleFinancialTerms (commission huissier % — PERCENT_TTC)', () => {
  it.each([0, 10, 20])('accepte huissier %i %% (≤ 20, sans justification)', (pct) => {
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'PERCENT_TTC',
        bailiffCommissionPercent: pct,
      }),
    ).not.toThrow();
  });

  it('accepte huissier 30 % AVEC justification', () => {
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'PERCENT_TTC',
        bailiffCommissionPercent: 30,
        bailiffCommissionJustification: 'Dossier complexe — gros lot judiciaire.',
      }),
    ).not.toThrow();
  });

  it('rejette huissier > 30 % (au-delà de la borne)', () => {
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'PERCENT_TTC',
        bailiffCommissionPercent: 30.001,
      }),
    ).toThrow(/30 %/);
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'PERCENT_TTC',
        bailiffCommissionPercent: 40,
      }),
    ).toThrow(/dépasser 30 %/);
  });

  it('rejette huissier > 20 % SANS justification (justification obligatoire)', () => {
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'PERCENT_TTC',
        bailiffCommissionPercent: 25,
      }),
    ).toThrow(/justification est obligatoire/);
    // 20.001 % déclenche déjà l'obligation
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'PERCENT_TTC',
        bailiffCommissionPercent: 20.001,
      }),
    ).toThrow(/justification est obligatoire/);
  });

  it('rejette huissier négatif', () => {
    expect(() =>
      validateSaleFinancialTerms({
        bailiffCommissionType: 'PERCENT_TTC',
        bailiffCommissionPercent: -5,
      }),
    ).toThrow(/négative/);
  });

  it('rejette PERCENT_TTC sans pourcentage (champ requis manquant)', () => {
    expect(() =>
      validateSaleFinancialTerms({ bailiffCommissionType: 'PERCENT_TTC' }),
    ).toThrow(/Pourcentage huissier manquant/);
  });
});

describe('F0.1 — resolveCreateTerms (résolution par rôle)', () => {
  it('vendeur : forfait 500 → FIXED_TTC, jamais de pourcentage', () => {
    const r = resolveCreateTerms(
      { platformCommissionPercent: 5, bailiffCommissionFixedTtc: 500 },
      'seller',
    );
    expect(r.platformCommissionPercent).toBe(5);
    expect(r.bailiffCommissionType).toBe('FIXED_TTC');
    expect(r.bailiffCommissionFixedTtc).toBe(500);
    expect(r.bailiffCommissionPercent).toBeNull();
  });

  it('vendeur : aucun forfait → NONE, défaut plateforme 5 %', () => {
    const r = resolveCreateTerms({}, 'seller');
    expect(r.platformCommissionPercent).toBe(5);
    expect(r.bailiffCommissionType).toBe('NONE');
    expect(r.bailiffCommissionFixedTtc).toBeNull();
  });

  it('admin : MazadTN 0 % volontaire → platform 0, NONE', () => {
    const r = resolveCreateTerms({ platformCommissionPercent: 0 }, 'admin');
    expect(r.platformCommissionPercent).toBe(0);
    expect(r.bailiffCommissionType).toBe('NONE');
  });

  it('huissier : PERCENT_TTC 10 % explicite', () => {
    const r = resolveCreateTerms(
      {
        platformCommissionPercent: 5,
        bailiffCommissionType: 'PERCENT_TTC',
        bailiffCommissionPercent: 10,
      },
      'bailiff',
    );
    expect(r.bailiffCommissionType).toBe('PERCENT_TTC');
    expect(r.bailiffCommissionPercent).toBe(10);
    expect(r.bailiffCommissionFixedTtc).toBeNull();
  });

  it('huissier : forfait sans type explicite → FIXED_TTC déduit', () => {
    const r = resolveCreateTerms({ bailiffCommissionFixedTtc: 750 }, 'huissier');
    expect(r.bailiffCommissionType).toBe('FIXED_TTC');
    expect(r.bailiffCommissionFixedTtc).toBe(750);
  });

  it('huissier : pourcentage sans type explicite → PERCENT_TTC déduit', () => {
    const r = resolveCreateTerms({ bailiffCommissionPercent: 12 }, 'auctioneer');
    expect(r.bailiffCommissionType).toBe('PERCENT_TTC');
    expect(r.bailiffCommissionPercent).toBe(12);
  });
});

describe('F0.1 — chaîne résolution → validation → calcul (cohérence bout-en-bout)', () => {
  it('huissier 30 % + justification : résout, valide et calcule (adj 100000 → net 65000)', () => {
    const r = resolveCreateTerms(
      {
        platformCommissionPercent: 5,
        bailiffCommissionType: 'PERCENT_TTC',
        bailiffCommissionPercent: 30,
        bailiffCommissionJustification: 'Gros lot — justifié.',
      },
      'bailiff',
    );
    expect(() =>
      validateSaleFinancialTerms({
        ...r,
        bailiffCommissionJustification: 'Gros lot — justifié.',
      }),
    ).not.toThrow();
    const c = FinancialSettlementService.compute({
      adjudicationPrice: 100000,
      platformCommissionPercent: r.platformCommissionPercent,
      bailiffCommissionType: r.bailiffCommissionType,
      bailiffCommissionPercent: r.bailiffCommissionPercent,
      bailiffCommissionFixedTtc: r.bailiffCommissionFixedTtc,
    });
    expect(c.platformCommissionTtc).toBe(5950); // 5 % HT 5000 + TVA 950
    expect(c.bailiffCommissionTtc).toBe(30000); // 30 %
    expect(c.sellerNetAmount).toBe(64050); // 100000 − 5950 − 30000
    expect(c.buyerPaidAmount).toBe(100000); // aucun supplément acheteur
  });

  it('vente volontaire forfait 500 : net 93550 (adj 100000, MazadTN 5 %)', () => {
    const r = resolveCreateTerms(
      { platformCommissionPercent: 5, bailiffCommissionFixedTtc: 500 },
      'seller',
    );
    const c = FinancialSettlementService.compute({
      adjudicationPrice: 100000,
      platformCommissionPercent: r.platformCommissionPercent,
      bailiffCommissionType: r.bailiffCommissionType,
      bailiffCommissionPercent: r.bailiffCommissionPercent,
      bailiffCommissionFixedTtc: r.bailiffCommissionFixedTtc,
    });
    expect(c.bailiffCommissionTtc).toBe(500);
    expect(c.sellerNetAmount).toBe(93550); // 100000 − 5950 (HT 5000 + TVA 950) − 500
  });
});

describe('F0.1 — hasAnyFinancialInput', () => {
  it('false sur payload sans champ financier', () => {
    expect(hasAnyFinancialInput({})).toBe(false);
    expect(hasAnyFinancialInput({ bailiffCommissionType: '' })).toBe(false);
  });
  it('true dès qu’un champ financier est présent', () => {
    expect(hasAnyFinancialInput({ platformCommissionPercent: 5 })).toBe(true);
    expect(hasAnyFinancialInput({ bailiffCommissionFixedTtc: 0 })).toBe(true);
    expect(hasAnyFinancialInput({ bailiffCommissionType: 'PERCENT_TTC' })).toBe(true);
  });
});
