/**
 * KYC pour enchérir — résolution (vente → global) + gate final.
 * Voir docs/business-rules/RG-kyc-encherir.md.
 */
import { kycBlocksBid, resolveKycRequired } from '../../common/kyc.util';

describe('resolveKycRequired (vente → global)', () => {
  it("vente 'required' → requis (même si global off)", () => {
    expect(resolveKycRequired({ globalKyc: false, saleKycMode: 'required' })).toBe(true);
  });

  it("vente 'not_required' → non requis (même si global on)", () => {
    expect(resolveKycRequired({ globalKyc: true, saleKycMode: 'not_required' })).toBe(false);
  });

  it("vente 'inherit' → suit le global (on)", () => {
    expect(resolveKycRequired({ globalKyc: true, saleKycMode: 'inherit' })).toBe(true);
  });

  it("vente 'inherit' → suit le global (off)", () => {
    expect(resolveKycRequired({ globalKyc: false, saleKycMode: 'inherit' })).toBe(false);
  });

  it('saleKycMode null → traité comme inherit → global', () => {
    expect(resolveKycRequired({ globalKyc: true, saleKycMode: null })).toBe(true);
  });
});

describe('kycBlocksBid', () => {
  it('KYC désactivé → jamais bloqué', () => {
    expect(kycBlocksBid({ kycRequired: false, isAdmin: false, hasValidatedId: false })).toBe(false);
  });
  it('KYC requis + pas de pièce → bloqué', () => {
    expect(kycBlocksBid({ kycRequired: true, isAdmin: false, hasValidatedId: false })).toBe(true);
  });
  it('KYC requis + pièce validée → autorisé', () => {
    expect(kycBlocksBid({ kycRequired: true, isAdmin: false, hasValidatedId: true })).toBe(false);
  });
  it('admin → jamais bloqué', () => {
    expect(kycBlocksBid({ kycRequired: true, isAdmin: true, hasValidatedId: false })).toBe(false);
  });
});
