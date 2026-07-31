import { PricingRule } from './entities/pricing-rule.entity';
import { LotPricingSnapshot } from './entities/lot-pricing-snapshot.entity';

export interface PricingDisplayDto {
  lotId: number;
  currentPrice: number;
  buyerRatePercent: number;
  buyerFeeAmount: number;
  buyerTotal: number;
  vatApplicable: boolean;
  vatAmount: number;
  buyerTotalWithVat: number;
  vatBase: 'full' | 'commission_only'; // 'full' si neuf, 'commission_only' sinon
  sellerRatePercent: number;
  sellerFeeAmount: number;
  sellerNet: number;
  isOverride: boolean;
  lockedAt: Date;
}

export interface BidPreviewDto {
  lotId: number;
  bidAmount: number;
  buyerRatePercent: number;
  buyerFeeAmount: number;
  buyerTotal: number;
  vatApplicable: boolean;
  vatAmount: number;
  buyerTotalWithVat: number;
  vatBase: 'full' | 'commission_only';
}

export class PricingRuleEngine {
  /** Resolve which rule to apply: category-specific first, then default fallback */
  static resolveRule(rules: PricingRule[], categoryId?: number | null): PricingRule | null {
    if (categoryId) {
      const categoryRule = rules.find(
        (r) => r.categoryId === categoryId && r.isActive,
      );
      if (categoryRule) return categoryRule;
    }
    return rules.find((r) => r.isDefault && r.isActive) ?? null;
  }

  /** Validate that a rate is within the min/max bounds */
  static validateRate(
    rule: PricingRule,
    buyerRate: number,
    sellerRate: number,
  ): { valid: boolean; reason?: string } {
    if (buyerRate < rule.buyerRateMin || buyerRate > rule.buyerRateMax) {
      return {
        valid: false,
        reason: `Taux acheteur ${(buyerRate * 100).toFixed(2)}% hors plage [${(rule.buyerRateMin * 100).toFixed(2)}%, ${(rule.buyerRateMax * 100).toFixed(2)}%]`,
      };
    }
    if (sellerRate < rule.sellerRateMin || sellerRate > rule.sellerRateMax) {
      return {
        valid: false,
        reason: `Taux vendeur ${(sellerRate * 100).toFixed(2)}% hors plage [${(rule.sellerRateMin * 100).toFixed(2)}%, ${(rule.sellerRateMax * 100).toFixed(2)}%]`,
      };
    }
    return { valid: true };
  }

  /** Compute buyer fee with floor (minFee) and cap (maxFee) */
  static computeBuyerFee(
    amount: number,
    buyerRate: number,
    minFee: number,
    maxFee: number | null,
  ): number {
    let fee = amount * buyerRate;
    if (fee < minFee) fee = minFee;
    if (maxFee !== null && fee > maxFee) fee = maxFee;
    return Math.round(fee * 1000) / 1000;
  }

  /** Compute seller fee with floor and cap */
  static computeSellerFee(
    amount: number,
    sellerRate: number,
    minFee: number,
    maxFee: number | null,
  ): number {
    let fee = amount * sellerRate;
    if (fee < minFee) fee = minFee;
    if (maxFee !== null && fee > maxFee) fee = maxFee;
    return Math.round(fee * 1000) / 1000;
  }

  /**
   * Calcule la TVA selon l'état du lot :
   *  - "neuf" : TVA 19% sur (prix + commission)  → lot neuf, TVA pleine
   *  - autre  : TVA 19% sur commission uniquement → lot d'occasion
   */
  static computeVat(
    price: number,
    buyerFeeAmount: number,
    vatApplicable: boolean,
    isNewItem: boolean,
  ): { vatAmount: number; vatBase: 'full' | 'commission_only' } {
    if (!vatApplicable) return { vatAmount: 0, vatBase: isNewItem ? 'full' : 'commission_only' };

    if (isNewItem) {
      // TVA sur prix adjugé complet (prix HTC + commission)
      const vatAmount = Math.round((price + buyerFeeAmount) * 0.19 * 1000) / 1000;
      return { vatAmount, vatBase: 'full' };
    } else {
      // TVA sur commission uniquement
      const vatAmount = Math.round(buyerFeeAmount * 0.19 * 1000) / 1000;
      return { vatAmount, vatBase: 'commission_only' };
    }
  }

  /** Build full display DTO from a snapshot and current price */
  static buildDisplayFromSnapshot(
    lotId: number,
    price: number,
    vatApplicable: boolean,
    snapshot: LotPricingSnapshot,
    condition?: string | null,
  ): PricingDisplayDto {
    const buyerRate = Number(snapshot.buyerRate);
    const sellerRate = Number(snapshot.sellerRate);
    const isNewItem = String(condition || '').toLowerCase() === 'neuf';

    const buyerFeeAmount = this.computeBuyerFee(
      price,
      buyerRate,
      Number(snapshot.minFeeBuyer),
      snapshot.maxFeeBuyer !== null ? Number(snapshot.maxFeeBuyer) : null,
    );

    const sellerFeeAmount = this.computeSellerFee(
      price,
      sellerRate,
      Number(snapshot.minFeeSeller),
      snapshot.maxFeeSeller !== null ? Number(snapshot.maxFeeSeller) : null,
    );

    const { vatAmount, vatBase } = this.computeVat(price, buyerFeeAmount, vatApplicable, isNewItem);

    return {
      lotId,
      currentPrice: price,
      buyerRatePercent: Math.round(buyerRate * 10000) / 100,
      buyerFeeAmount,
      buyerTotal: Math.round((price + buyerFeeAmount) * 1000) / 1000,
      vatApplicable,
      vatAmount,
      vatBase,
      buyerTotalWithVat: Math.round((price + buyerFeeAmount + vatAmount) * 1000) / 1000,
      sellerRatePercent: Math.round(sellerRate * 10000) / 100,
      sellerFeeAmount,
      sellerNet: Math.round((price - sellerFeeAmount) * 1000) / 1000,
      isOverride: snapshot.isOverride,
      lockedAt: snapshot.lockedAt,
    };
  }

  /** Build bid preview DTO */
  static buildBidPreview(
    lotId: number,
    bidAmount: number,
    vatApplicable: boolean,
    snapshot: LotPricingSnapshot,
    condition?: string | null,
  ): BidPreviewDto {
    const buyerRate = Number(snapshot.buyerRate);
    const isNewItem = String(condition || '').toLowerCase() === 'neuf';

    const buyerFeeAmount = this.computeBuyerFee(
      bidAmount,
      buyerRate,
      Number(snapshot.minFeeBuyer),
      snapshot.maxFeeBuyer !== null ? Number(snapshot.maxFeeBuyer) : null,
    );

    const { vatAmount, vatBase } = this.computeVat(bidAmount, buyerFeeAmount, vatApplicable, isNewItem);

    return {
      lotId,
      bidAmount,
      buyerRatePercent: Math.round(buyerRate * 10000) / 100,
      buyerFeeAmount,
      buyerTotal: Math.round((bidAmount + buyerFeeAmount) * 1000) / 1000,
      vatApplicable,
      vatAmount,
      vatBase,
      buyerTotalWithVat: Math.round((bidAmount + buyerFeeAmount + vatAmount) * 1000) / 1000,
    };
  }
}
