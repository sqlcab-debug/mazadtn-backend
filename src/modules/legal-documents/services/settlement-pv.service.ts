/**
 * F0.2 — SettlementPvService
 *
 * Fait du Financial Settlement Engine la SOURCE OFFICIELLE des données
 * financières du Procès-Verbal.
 *
 *   financial_settlement (LOCKED)  →  bloc financier PV  →  pv_hash  →  audit
 *
 * Garanties :
 *  - Gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED : no-op (null) si OFF → PV inchangé.
 *  - Lecture seule du settlement (jamais de recalcul) : le PV est une COPIE
 *    juridique fidèle du settlement officiel — montants identiques, par construction.
 *  - N'utilise que des settlements **LOCKED** (immuables) → hash stable.
 *  - Fonctions de mapping/hash PURES (testables sans DB).
 */
import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as crypto from 'node:crypto';
import { FinancialSettlement } from '../../financial-settlement/entities/financial-settlement.entity';
import { FinancialSettlementConfigService } from '../../financial-settlement/financial-settlement-config.service';
import { PvAuditTrail, PvAuditEvent } from '../entities/pv-audit-trail.entity';

/** Bloc financier officiel d'un PV, dérivé d'un settlement LOCKED. */
export interface FinancialPvBlock {
  adjudicationPrice: number;
  platformCommissionTtc: number;
  bailiffCommissionTtc: number;
  sellerNetAmount: number;
  vatRate: number;
  currency: string;
  /** Note légale fixe : la TVA est incluse dans les commissions TTC. */
  vatNote: string;
  // Traçabilité du settlement source
  settlementId: string;
  settlementDate: string; // ISO 8601 (created_at du settlement)
  settlementStatus: string; // LOCKED
  settlementVersion: string; // version de schéma documentaire
}

export const PV_FINANCIAL_VAT_NOTE = 'TVA comprise dans les commissions TTC';
export const PV_FINANCIAL_SCHEMA_VERSION = '1.0';

function num(x: any): number {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

/** Sérialisation canonique déterministe (clés triées) pour un hash stable. */
function canonical(obj: Record<string, any>): string {
  const keys = Object.keys(obj).sort();
  return JSON.stringify(obj, keys);
}

@Injectable()
export class SettlementPvService {
  private readonly logger = new Logger(SettlementPvService.name);

  constructor(
    @Optional()
    @InjectRepository(FinancialSettlement)
    private readonly settlementRepo?: Repository<FinancialSettlement>,
    @Optional()
    @InjectRepository(PvAuditTrail)
    private readonly pvAuditRepo?: Repository<PvAuditTrail>,
    @Optional()
    private readonly config?: FinancialSettlementConfigService,
  ) {}

  /** Le moteur de règlement est-il actif ? (FINANCIAL_SETTLEMENT_ENGINE_ENABLED) */
  isEnabled(): boolean {
    return !!this.config?.isEnabled();
  }

  /**
   * PURE — Construit le bloc financier officiel du PV à partir d'un settlement.
   * Les montants sont COPIÉS tels quels (aucun recalcul) → identité settlement↔PV.
   */
  static buildFinancialBlock(s: FinancialSettlement): FinancialPvBlock {
    const createdAt =
      s.createdAt instanceof Date ? s.createdAt : new Date(s.createdAt as any);
    return {
      adjudicationPrice: num(s.adjudicationPrice),
      platformCommissionTtc: num(s.platformCommissionTtc),
      bailiffCommissionTtc: num(s.bailiffCommissionTtc),
      sellerNetAmount: num(s.sellerNetAmount),
      vatRate: num(s.vatRate),
      currency: s.currency || 'TND',
      vatNote: PV_FINANCIAL_VAT_NOTE,
      settlementId: s.id,
      settlementDate: isNaN(createdAt.getTime())
        ? ''
        : createdAt.toISOString(),
      settlementStatus: s.status,
      settlementVersion: PV_FINANCIAL_SCHEMA_VERSION,
    };
  }

  /**
   * PURE — Hash documentaire SHA-256 garantissant l'intégrité financière du PV.
   * Calculé sur les données financières clés + l'identité/date du settlement.
   * Déterministe (canonical JSON) → stable pour un même settlement.
   */
  static computePvHash(block: FinancialPvBlock): string {
    const payload = {
      settlementId: block.settlementId,
      adjudicationPrice: block.adjudicationPrice,
      platformCommissionTtc: block.platformCommissionTtc,
      bailiffCommissionTtc: block.bailiffCommissionTtc,
      sellerNetAmount: block.sellerNetAmount,
      currency: block.currency,
      settlementDate: block.settlementDate,
    };
    return crypto
      .createHash('sha256')
      .update(canonical(payload), 'utf8')
      .digest('hex');
  }

  /**
   * Récupère le settlement LOCKED d'une vente (le plus récent verrouillé).
   * No-op (null) si flag OFF ou aucun settlement verrouillé.
   */
  async getLockedSettlementForSale(
    saleId: string | null,
  ): Promise<FinancialSettlement | null> {
    if (!this.isEnabled() || !saleId || !this.settlementRepo) return null;
    try {
      return await this.settlementRepo.findOne({
        where: { saleId, status: 'LOCKED' as any },
        order: { lockedAt: 'DESC' as any },
      });
    } catch (e) {
      this.logger.warn(
        `[PV-F0.2] lookup settlement sale=${saleId}: ${(e as Error).message}`,
      );
      return null;
    }
  }

  /**
   * Construit le bloc financier + pv_hash pour une vente (best-effort, gaté).
   * Renvoie null si flag OFF ou aucun settlement LOCKED → PV inchangé.
   */
  async buildForSale(
    saleId: string | null,
  ): Promise<{ block: FinancialPvBlock; pvHash: string } | null> {
    const settlement = await this.getLockedSettlementForSale(saleId);
    if (!settlement) return null;
    const block = SettlementPvService.buildFinancialBlock(settlement);
    const pvHash = SettlementPvService.computePvHash(block);
    return { block, pvHash };
  }

  /** Enregistre une entrée d'audit PV (append-only ; best-effort). */
  async recordAudit(entry: {
    event: PvAuditEvent;
    documentNumber?: string | null;
    saleId?: string | null;
    lotId?: string | null;
    settlementId?: string | null;
    pvHash?: string | null;
    performedBy?: string | null;
    performedByRole?: string | null;
    source?: string | null;
    note?: string | null;
  }): Promise<void> {
    if (!this.pvAuditRepo) return;
    try {
      await this.pvAuditRepo.save(
        this.pvAuditRepo.create({
          event: entry.event,
          documentNumber: entry.documentNumber ?? null,
          saleId: entry.saleId ?? null,
          lotId: entry.lotId ?? null,
          settlementId: entry.settlementId ?? null,
          pvHash: entry.pvHash ?? null,
          performedBy: entry.performedBy ?? null,
          performedByRole: entry.performedByRole ?? null,
          source: entry.source ?? 'legal_document_pv',
          note: entry.note ?? null,
        }),
      );
    } catch (e) {
      this.logger.warn(
        `[PV-F0.2] audit write failed (${entry.event}): ${(e as Error).message}`,
      );
    }
  }
}
