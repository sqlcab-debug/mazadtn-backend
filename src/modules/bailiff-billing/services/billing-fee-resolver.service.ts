/**
 * BillingFeeResolverService — résolution du barème d'honoraires + calcul des montants.
 *
 * Priorité de résolution (la 1re trouvée gagne) :
 *   1. Règle spécifique huissier  (bailiff_id = X)
 *   2. Règle spécifique bureau     (bailiff_office_id = Y, bailiff_id NULL)
 *   3. Règle globale               (bailiff_id NULL, bailiff_office_id NULL)
 *   4. Fallback codé (cf. DEFAULT_FIXED) si aucune règle active.
 *
 * Une règle est active si: is_active AND effective_from <= at AND (effective_to IS NULL OR effective_to > at).
 * Le calcul ne LÈVE JAMAIS d'exception (facturation non bloquante).
 */
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThanOrEqual, Repository } from 'typeorm';
import { BailiffFeeRule } from '../entities/bailiff-fee-rule.entity';
import { BailiffFeePricingMode, BailiffInvoiceType } from '../enums/billing.enums';
import { BillingConfigService } from './billing-config.service';

/** Barème par défaut (cahier des charges §5) — utilisé si aucune règle en base */
export const DEFAULT_FEE: Record<string, { mode: BailiffFeePricingMode; fixed: number }> = {
  [BailiffInvoiceType.LEGAL_VALIDATION]: { mode: BailiffFeePricingMode.FIXED, fixed: 50 },
  [BailiffInvoiceType.OFFICIAL_PV]: { mode: BailiffFeePricingMode.FIXED, fixed: 30 },
  [BailiffInvoiceType.SALE_SUPERVISION]: { mode: BailiffFeePricingMode.FIXED, fixed: 80 },
  [BailiffInvoiceType.JUDICIAL_SALE]: { mode: BailiffFeePricingMode.FIXED, fixed: 150 },
  [BailiffInvoiceType.LOT_CERTIFICATION]: { mode: BailiffFeePricingMode.PER_LOT, fixed: 10 },
  [BailiffInvoiceType.CANCELLATION_REVIEW]: { mode: BailiffFeePricingMode.FIXED, fixed: 40 },
};

export interface AmountInput {
  baseAmount?: number; // assiette (ex. prix d'adjudication), pour PERCENTAGE
  lotCount?: number; // pour PER_LOT
}

export interface AmountBreakdown {
  feeRuleId: string | null;
  pricingMode: string;
  feePercent: number;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  mazadtnCommission: number;
  bailiffNet: number;
}

@Injectable()
export class BillingFeeResolverService {
  private readonly logger = new Logger(BillingFeeResolverService.name);

  constructor(
    @InjectRepository(BailiffFeeRule)
    private readonly feeRuleRepo: Repository<BailiffFeeRule>,
    private readonly config: BillingConfigService,
  ) {}

  /** Résout la règle applicable selon la priorité huissier > bureau > global. */
  async resolveRule(
    serviceType: string,
    bailiffId: string | null,
    bailiffOfficeId: string | null,
    at: Date = new Date(),
  ): Promise<BailiffFeeRule | null> {
    // 1. spécifique huissier
    if (bailiffId) {
      const r = await this.findActive({ serviceType, bailiffId, bailiffOfficeId: null }, at);
      if (r) return r;
    }
    // 2. spécifique bureau
    if (bailiffOfficeId) {
      const r = await this.findActive({ serviceType, bailiffId: null, bailiffOfficeId }, at);
      if (r) return r;
    }
    // 3. global
    return this.findActive({ serviceType, bailiffId: null, bailiffOfficeId: null }, at);
  }

  private async findActive(
    where: { serviceType: string; bailiffId: string | null; bailiffOfficeId: string | null },
    at: Date,
  ): Promise<BailiffFeeRule | null> {
    try {
      const rows = await this.feeRuleRepo.find({
        where: {
          serviceType: where.serviceType,
          bailiffId: where.bailiffId === null ? IsNull() : where.bailiffId,
          bailiffOfficeId: where.bailiffOfficeId === null ? IsNull() : where.bailiffOfficeId,
          isActive: true,
          effectiveFrom: LessThanOrEqual(at),
        },
        order: { effectiveFrom: 'DESC' },
        take: 5,
      });
      // filtre fenêtre effective_to (NULL ou > at) — fait en mémoire pour gérer NULL proprement
      const valid = rows.find((r) => !r.effectiveTo || new Date(r.effectiveTo) > at);
      return valid ?? null;
    } catch (e: any) {
      this.logger.warn(`findActive error: ${e?.message}`);
      return null;
    }
  }

  /** Calcule les montants. Si rule absente → fallback DEFAULT_FEE. Ne lève jamais. */
  computeAmounts(
    serviceType: string,
    rule: BailiffFeeRule | null,
    input: AmountInput = {},
  ): AmountBreakdown {
    const baseAmount = num(input.baseAmount, 0);
    const lotCount = Math.max(1, Math.floor(num(input.lotCount, 1)));

    let mode: string;
    let fixed = 0;
    let percent = 0;
    let taxRate: number;
    let min: number | null = null;
    let max: number | null = null;

    if (rule) {
      mode = rule.pricingMode;
      fixed = num(rule.fixedAmount, 0);
      percent = num(rule.percentageRate, 0);
      taxRate = num(rule.taxRate, this.config.defaultVatPercent);
      min = rule.minAmount != null ? num(rule.minAmount, 0) : null;
      max = rule.maxAmount != null ? num(rule.maxAmount, 0) : null;
    } else {
      const def = DEFAULT_FEE[serviceType];
      mode = def ? def.mode : BailiffFeePricingMode.FIXED;
      fixed = def ? def.fixed : 0;
      percent = 0;
      taxRate = this.config.defaultVatPercent;
    }

    let subtotal = 0;
    switch (mode) {
      case BailiffFeePricingMode.PERCENTAGE:
        subtotal = (baseAmount * percent) / 100;
        break;
      case BailiffFeePricingMode.FIXED_PLUS_PERCENTAGE:
        subtotal = fixed + (baseAmount * percent) / 100;
        break;
      case BailiffFeePricingMode.PER_LOT:
        subtotal = fixed * lotCount;
        break;
      case BailiffFeePricingMode.FIXED:
      default:
        subtotal = fixed;
        break;
    }

    if (min != null && subtotal < min) subtotal = min;
    if (max != null && subtotal > max) subtotal = max;

    const taxAmount = round3((subtotal * taxRate) / 100);
    subtotal = round3(subtotal);
    const total = round3(subtotal + taxAmount);

    const commissionPct = this.config.mazadtnCommissionPercent;
    const mazadtnCommission = round3((subtotal * commissionPct) / 100);
    const bailiffNet = round3(total - mazadtnCommission);

    return {
      feeRuleId: rule?.id ?? null,
      pricingMode: mode,
      feePercent: percent,
      subtotal,
      taxRate,
      taxAmount,
      total,
      mazadtnCommission,
      bailiffNet,
    };
  }
}

function num(v: any, dflt: number): number {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : dflt;
}
function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}
