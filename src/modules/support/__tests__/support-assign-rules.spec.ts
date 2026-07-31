import { canAssign, allowedTargetRoles, normRole, sellerNeedsOwnSale } from '../support-assign.rules';

/**
 * Support-Assign — matrice de règles (fonction pure, sans DB).
 */
describe('Support-Assign rules', () => {
  it('ADMIN peut assigner superviseur / huissier / vendeur', () => {
    for (const t of ['supervisor', 'bailiff', 'seller']) expect(canAssign('admin', t)).toBe(true);
    for (const t of ['supervisor', 'bailiff', 'seller']) expect(canAssign('super_admin', t)).toBe(true);
  });

  it('SUPERVISEUR peut assigner huissier / vendeur / superviseur', () => {
    expect(canAssign('supervisor', 'bailiff')).toBe(true);
    expect(canAssign('supervisor', 'seller')).toBe(true);
    expect(canAssign('supervisor', 'supervisor')).toBe(true);
  });

  it('HUISSIER peut assigner UNIQUEMENT superviseur', () => {
    expect(canAssign('bailiff', 'supervisor')).toBe(true);
    expect(canAssign('bailiff', 'seller')).toBe(false);
    expect(canAssign('bailiff', 'bailiff')).toBe(false);
  });

  it('VENDEUR peut assigner superviseur / huissier (règle propre-vente gérée à part)', () => {
    expect(canAssign('seller', 'supervisor')).toBe(true);
    expect(canAssign('seller', 'bailiff')).toBe(true);
    expect(canAssign('seller', 'seller')).toBe(false);
    expect(sellerNeedsOwnSale('seller')).toBe(true);
    expect(sellerNeedsOwnSale('supervisor')).toBe(false);
  });

  it('ACHETEUR ne peut rien assigner', () => {
    for (const t of ['supervisor', 'bailiff', 'seller']) expect(canAssign('buyer', t)).toBe(false);
    expect(allowedTargetRoles('buyer')).toEqual([]);
  });

  it('normalise les alias huissier (huissier/auctioneer → bailiff)', () => {
    expect(normRole('huissier')).toBe('bailiff');
    expect(normRole('auctioneer')).toBe('bailiff');
    expect(canAssign('huissier', 'supervisor')).toBe(true); // huissier = bailiff
    expect(canAssign('supervisor', 'huissier')).toBe(true); // cible huissier
  });

  it('normalise les alias vendeur (vendeur/vendor → seller)', () => {
    expect(normRole('vendeur')).toBe('seller');
    expect(canAssign('admin', 'vendeur')).toBe(true);
  });
});
