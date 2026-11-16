import { CrmScoringService, CrmAggregates } from '../services/crm-scoring.service';
import { CrmCustomerStatus, CrmProfileType, CrmRiskLevel } from '../enums/crm.enums';

/**
 * CRM MVP — tests unitaires du scoring (fonction PURE, sans DB).
 * Couvre les règles : trust ↑/↓, loyalty selon activité, risk HIGH si
 * impayés/litiges multiples, VIP si activité élevée + risque LOW.
 */
describe('CrmScoringService.computeScores', () => {
  // DataSource non utilisé par computeScores → fake.
  const svc = new CrmScoringService({} as any);
  const NOW = new Date('2026-06-15T00:00:00Z');

  function agg(partial: Partial<CrmAggregates>): CrmAggregates {
    return {
      role: 'buyer',
      bidsCount: 0,
      wonLotsCount: 0,
      purchasesCount: 0,
      totalSpent: 0,
      latePaymentsCount: 0,
      salesCount: 0,
      totalRevenueGenerated: 0,
      disputesCount: 0,
      avgSellerRating: null,
      lastActivityAt: null,
      ...partial,
    };
  }

  it('client sans activité → PROSPECT, profil dérivé du rôle', () => {
    const r = svc.computeScores(agg({ role: 'buyer' }), NOW);
    expect(r.customerStatus).toBe(CrmCustomerStatus.PROSPECT);
    expect(r.profileType).toBe(CrmProfileType.BUYER);
    expect(r.riskLevel).toBe(CrmRiskLevel.LOW);
  });

  it('vendeur sans activité → profil SELLER', () => {
    const r = svc.computeScores(agg({ role: 'seller' }), NOW);
    expect(r.profileType).toBe(CrmProfileType.SELLER);
  });

  it('acheteur fiable (paiements réglés) → trust élevé, profil BUYER, ACTIVE', () => {
    const r = svc.computeScores(
      agg({ bidsCount: 3, purchasesCount: 2, wonLotsCount: 2, totalSpent: 1000, lastActivityAt: NOW }),
      NOW,
    );
    expect(r.trustScore).toBeGreaterThan(50);
    expect(r.profileType).toBe(CrmProfileType.BUYER);
    expect(r.riskLevel).toBe(CrmRiskLevel.LOW);
    expect([CrmCustomerStatus.ACTIVE, CrmCustomerStatus.VIP]).toContain(r.customerStatus);
  });

  it('impayés multiples (≥2) → risque HIGH + trust abaissé (statut ACTIVE, le risque est dans risk_level)', () => {
    const r = svc.computeScores(
      agg({ bidsCount: 2, purchasesCount: 1, latePaymentsCount: 3, lastActivityAt: NOW }),
      NOW,
    );
    expect(r.riskLevel).toBe(CrmRiskLevel.HIGH);
    expect(r.customerStatus).toBe(CrmCustomerStatus.ACTIVE);
    expect(r.trustScore).toBeLessThan(50);
  });

  it('1 impayé (défaut de paiement) → risque HIGH', () => {
    const r = svc.computeScores(
      agg({ bidsCount: 1, purchasesCount: 1, latePaymentsCount: 1, lastActivityAt: NOW }),
      NOW,
    );
    expect(r.riskLevel).toBe(CrmRiskLevel.HIGH);
  });

  it('litiges multiples → risque HIGH', () => {
    const r = svc.computeScores(agg({ disputesCount: 2, lastActivityAt: NOW }), NOW);
    expect(r.riskLevel).toBe(CrmRiskLevel.HIGH);
  });

  it('activité élevée + risque LOW → VIP (loyalty ≥ 70)', () => {
    const r = svc.computeScores(
      agg({ bidsCount: 20, purchasesCount: 8, wonLotsCount: 8, totalSpent: 9000, lastActivityAt: NOW }),
      NOW,
    );
    expect(r.loyaltyScore).toBeGreaterThanOrEqual(70);
    expect(r.riskLevel).toBe(CrmRiskLevel.LOW);
    expect(r.customerStatus).toBe(CrmCustomerStatus.VIP);
  });

  it('activité mixte achat+vente → profil BOTH', () => {
    const r = svc.computeScores(
      agg({ role: 'seller', bidsCount: 2, purchasesCount: 1, salesCount: 3, lastActivityAt: NOW }),
      NOW,
    );
    expect(r.profileType).toBe(CrmProfileType.BOTH);
  });

  it('client avec activité → ACTIVE (pas de statut INACTIVE au MVP)', () => {
    const r = svc.computeScores(
      agg({ bidsCount: 1, purchasesCount: 1, lastActivityAt: new Date('2025-01-01T00:00:00Z') }),
      NOW,
    );
    expect(r.customerStatus).toBe(CrmCustomerStatus.ACTIVE);
  });

  it('bon score vendeur (rating) augmente le trust', () => {
    const low = svc.computeScores(agg({ role: 'seller', salesCount: 2, avgSellerRating: 2, lastActivityAt: NOW }), NOW);
    const high = svc.computeScores(agg({ role: 'seller', salesCount: 2, avgSellerRating: 5, lastActivityAt: NOW }), NOW);
    expect(high.trustScore).toBeGreaterThan(low.trustScore);
  });

  it('scores bornés à [0,100]', () => {
    const r = svc.computeScores(
      agg({ bidsCount: 999, purchasesCount: 999, latePaymentsCount: 0, lastActivityAt: NOW }),
      NOW,
    );
    expect(r.loyaltyScore).toBeLessThanOrEqual(100);
    expect(r.loyaltyScore).toBeGreaterThanOrEqual(0);
    expect(r.trustScore).toBeLessThanOrEqual(100);
    expect(r.trustScore).toBeGreaterThanOrEqual(0);
  });
});
