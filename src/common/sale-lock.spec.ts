import {
  SALE_FULLY_LOCKED_STATUSES,
  isSaleContentFrozen,
  isSaleFullyLocked,
  isLotMutationLocked,
  nonDateFields,
  isDatesOnlyPatch,
} from './sale-lock';

describe('sale-lock — gel du contenu en révision juridique', () => {
  it('legal_review → contenu gelé (dates encore modifiables)', () => {
    expect(isSaleContentFrozen('legal_review')).toBe(true);
    expect(isSaleFullyLocked('legal_review')).toBe(false); // les dates restent permises
  });

  it('statuts encore ouverts → rien de gelé', () => {
    for (const s of ['draft', 'preparation', 'pending', 'submitted']) {
      expect(isSaleContentFrozen(s)).toBe(false);
      expect(isSaleFullyLocked(s)).toBe(false);
      expect(isLotMutationLocked(s)).toBe(false);
    }
  });

  it('insensible à la casse / valeurs nulles', () => {
    expect(isSaleContentFrozen('LEGAL_REVIEW')).toBe(true);
    expect(isSaleContentFrozen(null)).toBe(false);
    expect(isSaleFullyLocked(undefined)).toBe(false);
  });
});

describe('sale-lock — verrou total après publication (dates comprises)', () => {
  it('tous les statuts publiés/clôturés verrouillent tout', () => {
    for (const s of SALE_FULLY_LOCKED_STATUSES) {
      expect(isSaleFullyLocked(s)).toBe(true);
      expect(isLotMutationLocked(s)).toBe(true);
    }
  });

  it('active/published/closed sont bien couverts', () => {
    expect(isSaleFullyLocked('active')).toBe(true);
    expect(isSaleFullyLocked('published')).toBe(true);
    expect(isSaleFullyLocked('closed')).toBe(true);
  });
});

describe('sale-lock — mutations de lots', () => {
  it('lot verrouillé en révision juridique ET après publication', () => {
    expect(isLotMutationLocked('legal_review')).toBe(true); // gel pendant la revue
    expect(isLotMutationLocked('active')).toBe(true); // gel après publication
  });
  it('lot libre tant que la vente est en préparation', () => {
    expect(isLotMutationLocked('preparation')).toBe(false);
    expect(isLotMutationLocked('draft')).toBe(false);
  });
});

describe('sale-lock — règle « dates seulement »', () => {
  it('accepte un patch de dates (camelCase et snake_case)', () => {
    expect(isDatesOnlyPatch({ startsAt: 'x', endsAt: 'y' })).toBe(true);
    expect(isDatesOnlyPatch({ starts_at: 'x', ends_at: 'y' })).toBe(true);
    expect(nonDateFields({ startsAt: 'x' })).toEqual([]);
  });

  it('refuse tout champ de contenu et le nomme', () => {
    expect(isDatesOnlyPatch({ title: 'Nouveau titre' })).toBe(false);
    expect(nonDateFields({ startsAt: 'x', title: 'T', depositAmount: 50 })).toEqual([
      'title',
      'depositAmount',
    ]);
  });

  it('patch vide = dates-only (aucune modification de contenu)', () => {
    expect(isDatesOnlyPatch({})).toBe(true);
    expect(isDatesOnlyPatch(null)).toBe(true);
  });

  // Régression réelle (2026-07-17) : le contrôleur reçoit une INSTANCE de UpdateSaleDto ; avec
  // target ES2023 toutes les clés du DTO existent (undefined si non envoyées). Un patch « dates
  // seulement » ne doit PAS être rejeté à cause de ces clés undefined.
  it('instance DTO (toutes clés présentes, contenu undefined) + dates = dates-only', () => {
    const dtoLike = {
      title: undefined, slug: undefined, description: undefined, sellerName: undefined,
      sellerType: undefined, saleType: undefined, depositAmount: undefined, isFeatured: undefined,
      platformCommissionPercent: undefined, bailiffCommissionType: undefined,
      startsAt: '2026-08-01T10:00:00Z', endsAt: '2026-08-10T18:00:00Z',
    };
    expect(nonDateFields(dtoLike)).toEqual([]);
    expect(isDatesOnlyPatch(dtoLike)).toBe(true);
  });

  it('un champ de contenu RÉELLEMENT fourni (non undefined) est toujours refusé', () => {
    const dtoLike = { title: 'Nouveau', description: undefined, startsAt: '2026-08-01T10:00:00Z' };
    expect(nonDateFields(dtoLike)).toEqual(['title']);
    expect(isDatesOnlyPatch(dtoLike)).toBe(false);
  });
});
