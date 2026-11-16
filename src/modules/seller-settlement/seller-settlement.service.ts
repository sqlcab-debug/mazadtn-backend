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
import { buildSellerDecompteHtml, type SellerDecompte } from '../../common/seller-decompte.template';
import { renderHtmlToPdfBuffer } from '../../common/html-to-pdf.util';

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
    ownerUserId?: string | null,
  ): Promise<FinancialSettlement[]> {
    if (!this.isEnabled() || !saleId || !this.settlementRepo) return [];
    try {
      const all = await this.settlementRepo.find({
        where: { saleId, status: 'LOCKED' as any },
      });
      // F-AUTHZ-SETTLE : si un propriétaire (vendeur) est fourni, on restreint aux
      // lots lui appartenant (via lots.seller_id résolu depuis son user_id). Sans
      // ce filtre, un vendeur récupérait le décompte financier complet (prix, comm.,
      // TVA, net) de la vente d'un AUTRE vendeur. Appel sans ownerUserId (admin /
      // chemins internes) → inchangé.
      if (!ownerUserId) return all;
      const sellerId = await this.resolveSellerId(ownerUserId);
      if (!sellerId || !this.dataSource) return [];
      const owned = await this.dataSource.query(
        `SELECT id FROM mazadtn.lots WHERE sale_id = $1 AND seller_id = $2`,
        [saleId, sellerId],
      );
      const ownedIds = new Set((owned || []).map((r: any) => r.id));
      return all.filter((s) => ownedIds.has(s.lotId));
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
    opts: {
      sellerId?: string | null;
      userId?: string | null;
      role?: string | null;
      totalLots?: number | null;
      generatedAt: string;
    },
  ): Promise<{
    statement: SellerSettlementStatement;
    settlementHash: string;
    documentHash: string;
  } | null> {
    // F-AUTHZ-SETTLE : un appelant vendeur est scopé à ses propres lots ; les
    // rôles privilégiés (admin/super_admin/superviseur) et les chemins internes
    // (sans rôle) voient l'intégralité de la vente (comportement historique).
    const role = String(opts.role || '').toLowerCase();
    const privileged =
      role === 'admin' || role === 'super_admin' || role === 'supervisor';
    const ownerUserId = !privileged && role ? opts.userId ?? null : null;
    const settlements = await this.getSettlementsForSale(saleId, ownerUserId);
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

  // ── Décompte de versement vendeur (génération à la demande, scopé vendeur) ──

  /** Résout sellers.id depuis le user_id du JWT (null si aucun profil vendeur). */
  private async resolveSellerId(userId: string): Promise<string | null> {
    if (!this.dataSource || !userId) return null;
    try {
      const rows = await this.dataSource.query(
        `SELECT id FROM mazadtn.sellers WHERE user_id = $1 LIMIT 1`,
        [userId],
      );
      return rows?.[0]?.id ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Décompte de versement d'une VENTE pour le vendeur connecté : montant adjugé
   * − commission MazadTN (HT + TVA) − commission huissier = NET. Scopé aux lots
   * du vendeur (jointure lots.seller_id). Chiffres COPIÉS des settlements LOCKED
   * (aucun recalcul). Renvoie null si le vendeur n'a aucun lot réglé dans la vente.
   */
  async getSellerDecompte(
    saleId: string,
    userId: string,
    generatedAt: string,
  ): Promise<SellerDecompte | null> {
    if (!this.dataSource || !saleId) return null;
    const sellerId = await this.resolveSellerId(userId);
    if (!sellerId) return null;
    const rows = await this.dataSource.query(
      `SELECT fs.lot_id, l.lot_number, l.title,
              fs.adjudication_price, fs.platform_commission_ht, fs.platform_commission_vat,
              fs.platform_commission_ttc, fs.bailiff_commission_ttc, fs.seller_net_amount,
              fs.vat_rate, fs.currency
         FROM mazadtn.financial_settlements fs
         JOIN mazadtn.lots l ON l.id = fs.lot_id
        WHERE fs.sale_id = $1 AND fs.status = 'LOCKED' AND l.seller_id = $2
        ORDER BY l.lot_number NULLS LAST, fs.lot_id`,
      [saleId, sellerId],
    );
    if (!rows?.length) return null;

    let saleTitle: string | null = null;
    let sellerName: string | null = null;
    try {
      const s = await this.dataSource.query(
        `SELECT title FROM mazadtn.sales WHERE id = $1 LIMIT 1`,
        [saleId],
      );
      saleTitle = s?.[0]?.title ?? null;
      const sn = await this.dataSource.query(
        `SELECT company_name FROM mazadtn.sellers WHERE id = $1 LIMIT 1`,
        [sellerId],
      );
      sellerName = sn?.[0]?.company_name ?? null;
    } catch {
      /* meta best-effort */
    }

    const lots = rows.map((r: any) => ({
      lotNumber: r.lot_number ?? null,
      title: r.title ?? null,
      adjudicationPrice: num(r.adjudication_price),
      platformCommissionTtc: num(r.platform_commission_ttc),
      bailiffCommissionTtc: num(r.bailiff_commission_ttc),
      sellerNetAmount: num(r.seller_net_amount),
    }));
    const totals = rows.reduce(
      (acc: any, r: any) => ({
        adjudication: round3(acc.adjudication + num(r.adjudication_price)),
        platformCommissionHt: round3(acc.platformCommissionHt + num(r.platform_commission_ht)),
        platformCommissionVat: round3(acc.platformCommissionVat + num(r.platform_commission_vat)),
        platformCommissionTtc: round3(acc.platformCommissionTtc + num(r.platform_commission_ttc)),
        bailiffCommissionTtc: round3(acc.bailiffCommissionTtc + num(r.bailiff_commission_ttc)),
        sellerNetAmount: round3(acc.sellerNetAmount + num(r.seller_net_amount)),
      }),
      { adjudication: 0, platformCommissionHt: 0, platformCommissionVat: 0, platformCommissionTtc: 0, bailiffCommissionTtc: 0, sellerNetAmount: 0 },
    );

    return {
      saleId,
      saleTitle,
      sellerName,
      currency: rows[0]?.currency || 'TND',
      vatRate: num(rows[0]?.vat_rate) || 19,
      generatedAt,
      lots,
      totals,
    };
  }

  /** PDF du décompte de versement (vente + vendeur connecté). Null si rien à verser. */
  async buildSellerDecomptePdf(
    saleId: string,
    userId: string,
  ): Promise<{ buffer: Buffer; filename: string } | null> {
    const d = await this.getSellerDecompte(saleId, userId, new Date().toISOString());
    if (!d) return null;
    const html = buildSellerDecompteHtml(d);
    const buffer = await renderHtmlToPdfBuffer(html);
    return { buffer, filename: `decompte-vendeur-${saleId.slice(0, 8)}.pdf` };
  }

  /**
   * Liste les VENTES du vendeur connecté ayant des règlements LOCKED, avec les
   * totaux (pour l'onglet « Mes règlements »). Un item = une vente téléchargeable.
   */
  async listSellerSales(userId: string): Promise<
    Array<{
      saleId: string;
      saleTitle: string | null;
      lotCount: number;
      totalAdjudication: number;
      totalPlatformTtc: number;
      totalBailiffTtc: number;
      totalNet: number;
    }>
  > {
    if (!this.dataSource) return [];
    const sellerId = await this.resolveSellerId(userId);
    if (!sellerId) return [];
    const rows = await this.dataSource.query(
      `SELECT fs.sale_id,
              MAX(s.title) AS sale_title,
              COUNT(*)::int AS lot_count,
              SUM(fs.adjudication_price) AS total_adjudication,
              SUM(fs.platform_commission_ttc) AS total_platform_ttc,
              SUM(fs.bailiff_commission_ttc) AS total_bailiff_ttc,
              SUM(fs.seller_net_amount) AS total_net,
              MAX(fs.created_at) AS last_at
         FROM mazadtn.financial_settlements fs
         JOIN mazadtn.lots l ON l.id = fs.lot_id
         LEFT JOIN mazadtn.sales s ON s.id = fs.sale_id
        WHERE fs.status = 'LOCKED' AND l.seller_id = $1
        GROUP BY fs.sale_id
        ORDER BY MAX(fs.created_at) DESC`,
      [sellerId],
    );
    return (rows || []).map((r: any) => ({
      saleId: r.sale_id,
      saleTitle: r.sale_title ?? null,
      lotCount: Number(r.lot_count || 0),
      totalAdjudication: num(r.total_adjudication),
      totalPlatformTtc: num(r.total_platform_ttc),
      totalBailiffTtc: num(r.total_bailiff_ttc),
      totalNet: num(r.total_net),
    }));
  }
}
