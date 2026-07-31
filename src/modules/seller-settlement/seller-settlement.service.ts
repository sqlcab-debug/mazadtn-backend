/**
 * F0.3 — SellerSettlementService — État de règlement vendeur.
 *
 * Produit le document officiel EXCLUSIVEMENT à partir de financial_settlements.
 * RÈGLE ABSOLUE : AUCUN recalcul des commissions/TVA/net. Les montants sont
 * COPIÉS depuis les settlements LOCKED ; seuls les TOTAUX par vente sont sommés
 * (agrégation, pas recalcul). Identité settlement ↔ document par construction.
 *
 *   financial_settlements (LOCKED) → statement → hash → signature Ed25519 → audit
 *
 * Gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED : no-op (null) si OFF.
 */
import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as crypto from 'node:crypto';
import { FinancialSettlement } from '../financial-settlement/entities/financial-settlement.entity';
import {
  FinancialSettlementConfigService,
} from '../financial-settlement/financial-settlement-config.service';
import { round3 } from '../financial-settlement/financial-settlement.service';
import { CryptoSignatureService } from '../security/services/crypto-signature.service';
import {
  SellerSettlementDocument,
  SellerSettlementLanguage,
} from './entities/seller-settlement-document.entity';
import {
  SellerSettlementAudit,
  SellerSettlementAuditEvent,
} from './entities/seller-settlement-audit.entity';

export interface SellerSettlementLotLine {
  lotId: string;
  title: string | null;
  adjudicationPrice: number;
  platformCommissionTtc: number;
  bailiffCommissionTtc: number;
  sellerNetAmount: number;
}

export interface SellerSettlementStatement {
  saleId: string;
  sellerId: string | null;
  currency: string;
  vatRate: number;
  lots: SellerSettlementLotLine[];
  totals: {
    adjudication: number;
    platformCommissionTtc: number;
    bailiffCommissionTtc: number;
    sellerNetAmount: number;
  };
  soldCount: number;
  unsoldCount: number;
  generatedAt: string; // ISO
}

export const SELLER_SETTLEMENT_VAT_NOTE_FR =
  'Les commissions sont TTC. La TVA est incluse dans les commissions.';
export const SELLER_SETTLEMENT_VAT_NOTE_AR =
  'العمولات تتضمن الأداء على القيمة المضافة';

function num(x: any): number {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

function canonical(obj: Record<string, any>): string {
  const keys = Object.keys(obj).sort();
  return JSON.stringify(obj, keys);
}

@Injectable()
export class SellerSettlementService {
  private readonly logger = new Logger(SellerSettlementService.name);

  constructor(
    @Optional()
    @InjectRepository(FinancialSettlement)
    private readonly settlementRepo?: Repository<FinancialSettlement>,
    @Optional()
    @InjectRepository(SellerSettlementDocument)
    private readonly docRepo?: Repository<SellerSettlementDocument>,
    @Optional()
    @InjectRepository(SellerSettlementAudit)
    private readonly auditRepo?: Repository<SellerSettlementAudit>,
    @Optional()
    private readonly dataSource?: DataSource,
    @Optional()
    private readonly config?: FinancialSettlementConfigService,
    @Optional()
    private readonly cryptoService?: CryptoSignatureService,
  ) {}

  isEnabled(): boolean {
    return !!this.config?.isEnabled();
  }

  // ── PURE : agrégation (copie + somme des totaux, JAMAIS de recalcul) ───────
  static buildStatement(
    settlements: FinancialSettlement[],
    opts: {
      sellerId?: string | null;
      totalLots?: number | null;
      generatedAt: string;
      lotTitles?: Record<string, string>;
    },
  ): SellerSettlementStatement {
    const lots: SellerSettlementLotLine[] = settlements
      .map((s) => ({
        lotId: s.lotId,
        title: opts.lotTitles?.[s.lotId] ?? null,
        adjudicationPrice: num(s.adjudicationPrice),
        platformCommissionTtc: num(s.platformCommissionTtc),
        bailiffCommissionTtc: num(s.bailiffCommissionTtc),
        sellerNetAmount: num(s.sellerNetAmount),
      }))
      .sort((a, b) => a.lotId.localeCompare(b.lotId));

    const totals = lots.reduce(
      (acc, l) => ({
        adjudication: round3(acc.adjudication + l.adjudicationPrice),
        platformCommissionTtc: round3(acc.platformCommissionTtc + l.platformCommissionTtc),
        bailiffCommissionTtc: round3(acc.bailiffCommissionTtc + l.bailiffCommissionTtc),
        sellerNetAmount: round3(acc.sellerNetAmount + l.sellerNetAmount),
      }),
      { adjudication: 0, platformCommissionTtc: 0, bailiffCommissionTtc: 0, sellerNetAmount: 0 },
    );

    const first = settlements[0];
    const soldCount = settlements.length;
    const unsoldCount =
      opts.totalLots != null ? Math.max(0, opts.totalLots - soldCount) : 0;

    return {
      saleId: first?.saleId ?? '',
      sellerId: opts.sellerId ?? null,
      currency: first?.currency || 'TND',
      vatRate: num(first?.vatRate) || 19,
      lots,
      totals,
      soldCount,
      unsoldCount,
      generatedAt: opts.generatedAt,
    };
  }

  /** PURE — empreinte des settlements SOURCES (provenance, sans date). */
  static computeSettlementHash(settlements: FinancialSettlement[]): string {
    const rows = settlements
      .map((s) => ({
        lotId: s.lotId,
        adjudicationPrice: num(s.adjudicationPrice),
        platformCommissionTtc: num(s.platformCommissionTtc),
        bailiffCommissionTtc: num(s.bailiffCommissionTtc),
        sellerNetAmount: num(s.sellerNetAmount),
      }))
      .sort((a, b) => a.lotId.localeCompare(b.lotId));
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(rows), 'utf8')
      .digest('hex');
  }

  /** PURE — seller_settlement_hash = SHA256(sale_id, seller_id, totaux, generated_at). */
  static computeDocumentHash(stmt: SellerSettlementStatement): string {
    const payload = {
      saleId: stmt.saleId,
      sellerId: stmt.sellerId ?? '',
      totalAdjudication: stmt.totals.adjudication,
      totalPlatformCommissionTtc: stmt.totals.platformCommissionTtc,
      totalBailiffCommissionTtc: stmt.totals.bailiffCommissionTtc,
      totalSellerNetAmount: stmt.totals.sellerNetAmount,
      generatedAt: stmt.generatedAt,
    };
    return crypto
      .createHash('sha256')
      .update(canonical(payload), 'utf8')
      .digest('hex');
  }

  // ── DB ──────────────────────────────────────────────────────────────────
  async getSettlementsForSale(
    saleId: string | null,
  ): Promise<FinancialSettlement[]> {
    if (!this.isEnabled() || !saleId || !this.settlementRepo) return [];
    try {
      return await this.settlementRepo.find({
        where: { saleId, status: 'LOCKED' as any },
      });
    } catch (e) {
      this.logger.warn(`[F0.3] lookup settlements sale=${saleId}: ${(e as Error).message}`);
      return [];
    }
  }

  /**
   * Construit l'état de règlement (gaté). Renvoie null si flag OFF ou aucun
   * settlement LOCKED. generatedAt doit être fourni (déterminisme du hash).
   */
  async buildForSale(
    saleId: string | null,
    opts: { sellerId?: string | null; totalLots?: number | null; generatedAt: string },
  ): Promise<{
    statement: SellerSettlementStatement;
    settlementHash: string;
    documentHash: string;
  } | null> {
    const settlements = await this.getSettlementsForSale(saleId);
    if (!settlements.length) return null;
    const statement = SellerSettlementService.buildStatement(settlements, opts);
    const settlementHash = SellerSettlementService.computeSettlementHash(settlements);
    const documentHash = SellerSettlementService.computeDocumentHash(statement);
    return { statement, settlementHash, documentHash };
  }

  /** Persiste un document d'état de règlement (best-effort). */
  async persistDocument(args: {
    statement: SellerSettlementStatement;
    settlementHash: string;
    documentHash: string;
    language?: SellerSettlementLanguage;
    documentUrl?: string | null;
    signatureId?: string | null;
  }): Promise<SellerSettlementDocument | null> {
    if (!this.docRepo) return null;
    const row = this.docRepo.create({
      saleId: args.statement.saleId,
      sellerId: args.statement.sellerId ?? null,
      settlementHash: args.settlementHash,
      documentHash: args.documentHash,
      signatureId: args.signatureId ?? null,
      language: args.language ?? 'bilingual',
      documentUrl: args.documentUrl ?? null,
      status: args.signatureId ? 'SIGNED' : 'GENERATED',
      payload: args.statement as any,
      generatedAt: new Date(args.statement.generatedAt),
    });
    return this.docRepo.save(row);
  }

  /**
   * Signe le document (Ed25519, réutilise CryptoSignatureService) et persiste la
   * signature dans legal_signatures. Renvoie l'id de signature (ou null).
   */
  async signDocument(args: {
    documentId: string;
    statement: SellerSettlementStatement;
    documentHash: string;
    actorId: string;
    actorRole?: string | null;
  }): Promise<string | null> {
    if (!this.cryptoService) return null;
    try {
      const payload = {
        resourceType: 'seller_settlement',
        resourceId: args.documentId,
        saleId: args.statement.saleId,
        sellerId: args.statement.sellerId,
        documentHash: args.documentHash,
        totals: args.statement.totals,
        generatedAt: args.statement.generatedAt,
      };
      const sig = this.cryptoService.sign(payload);
      if (!this.dataSource) return null;
      const rows = await this.dataSource.query(
        `INSERT INTO mazadtn.legal_signatures
           (id, resource_type, resource_id, sale_id, signed_by_user_id, signed_by_role,
            payload_hash, payload_canonical, signature, algorithm, public_key_fingerprint,
            signed_at, metadata)
         VALUES
           (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, NOW(), $11::jsonb)
         RETURNING id`,
        [
          'seller_settlement',
          args.documentId,
          args.statement.saleId,
          args.actorId,
          args.actorRole ?? null,
          sig.payloadHash,
          JSON.stringify(payload),
          sig.signature,
          sig.algorithm,
          sig.publicKeyFingerprint,
          JSON.stringify({ source: 'seller_settlement_document' }),
        ],
      );
      return rows?.[0]?.id ?? null;
    } catch (e) {
      this.logger.warn(`[F0.3] signDocument: ${(e as Error).message}`);
      return null;
    }
  }

  async recordAudit(entry: {
    event: SellerSettlementAuditEvent;
    documentId?: string | null;
    saleId?: string | null;
    sellerId?: string | null;
    documentHash?: string | null;
    performedBy?: string | null;
    performedByRole?: string | null;
    source?: string | null;
    note?: string | null;
  }): Promise<void> {
    if (!this.auditRepo) return;
    try {
      await this.auditRepo.save(
        this.auditRepo.create({
          event: entry.event,
          documentId: entry.documentId ?? null,
          saleId: entry.saleId ?? null,
          sellerId: entry.sellerId ?? null,
          documentHash: entry.documentHash ?? null,
          performedBy: entry.performedBy ?? null,
          performedByRole: entry.performedByRole ?? null,
          source: entry.source ?? 'seller_settlement',
          note: entry.note ?? null,
        }),
      );
    } catch (e) {
      this.logger.warn(`[F0.3] audit (${entry.event}): ${(e as Error).message}`);
    }
  }

  /** Liste les documents d'un vendeur (espace vendeur). */
  async listForSeller(sellerId: string): Promise<SellerSettlementDocument[]> {
    if (!this.docRepo || !sellerId) return [];
    try {
      return await this.docRepo.find({
        where: { sellerId },
        order: { createdAt: 'DESC' as any },
      });
    } catch {
      return [];
    }
  }
}
