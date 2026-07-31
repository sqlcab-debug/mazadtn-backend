/**
 * BillingService — cœur de la facturation huissier (PHASE 4).
 *
 * - createInvoiceForEvent: génère UNE facture pour un événement métier, de façon
 *   IDEMPOTENTE (clé sale|lot|type|bailiff + index unique). Pas de double facturation.
 * - buildIdempotencyKey / generateInvoiceNumber: helpers déterministes.
 * - seedDefaultFeeRules: insère le barème global par défaut (idempotent).
 * - lectures scoping huissier (listForBailiff, getForBailiff).
 *
 * NB: l'audit hash-chain est branché en PHASE 5, les hooks fire-and-forget en PHASE 6.
 * createInvoiceForEvent ne gate PAS sur le flag (c'est la logique de travail) ;
 * le gate BAILIFF_BILLING_ENABLED est appliqué côté hooks.
 */
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BillingFeeResolverService, DEFAULT_FEE } from './billing-fee-resolver.service';
import { BillingWalletService } from './billing-wallet.service';
import { BillingConfigService } from './billing-config.service';
import { ActivityLogChainService } from '../../versioning/activity-log-chain.service';
import { BillingPdfService } from './billing-pdf.service';
import {
  BailiffInvoiceStatus,
  BailiffInvoiceType,
  BailiffWalletTransactionType,
} from '../enums/billing.enums';

export interface CreateInvoiceInput {
  invoiceType: string;
  saleId?: string | null;
  lotId?: string | null;
  pvId?: string | null;
  bailiffId: string;
  bailiffOfficeId?: string | null;
  baseAmount?: number;
  lotCount?: number;
  createdBy?: string | null;
  metadata?: Record<string, any> | null;
  /** Contexte acteur pour l'audit (traçabilité juridique) */
  actorId?: string | null;
  actorRole?: string | null;
  actorEmail?: string | null;
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly feeResolver: BillingFeeResolverService,
    private readonly wallet: BillingWalletService,
    private readonly config: BillingConfigService,
    @Optional() private readonly chain?: ActivityLogChainService,
    @Optional() private readonly pdfService?: BillingPdfService,
  ) {}

  /** Clé d'idempotence : un même événement ne produit qu'une facture. */
  buildIdempotencyKey(input: {
    saleId?: string | null;
    lotId?: string | null;
    invoiceType: string;
    bailiffId: string;
  }): string {
    return [
      input.saleId ?? '-',
      input.lotId ?? '-',
      input.invoiceType,
      input.bailiffId,
    ].join('|');
  }

  /** Numéro de facture séquentiel : BAILIFF-YYYY-NNNNNNNNN */
  async generateInvoiceNumber(at: Date = new Date()): Promise<string> {
    const year = at.getUTCFullYear();
    const rows = await this.dataSource.query(
      `SELECT nextval('mazadtn.bailiff_invoice_seq') AS n`,
    );
    const n = String(rows?.[0]?.n ?? '0').padStart(9, '0');
    return `BAILIFF-${year}-${n}`;
  }

  /**
   * Crée (ou retourne l'existante) une facture pour un événement.
   * Idempotent : si une facture existe déjà pour la clé, elle est retournée telle quelle.
   */
  async createInvoiceForEvent(input: CreateInvoiceInput): Promise<any> {
    const idempotencyKey = this.buildIdempotencyKey(input);

    // 1) court-circuit si déjà facturé
    const existing = await this.findByIdempotencyKey(idempotencyKey);
    if (existing) {
      this.logger.debug(`invoice already exists for key ${idempotencyKey}`);
      return existing;
    }

    // 2) barème + montants
    const rule = await this.feeResolver.resolveRule(
      input.invoiceType,
      input.bailiffId,
      input.bailiffOfficeId ?? null,
    );
    const amounts = this.feeResolver.computeAmounts(input.invoiceType, rule, {
      baseAmount: input.baseAmount,
      lotCount: input.lotCount,
    });

    // 3) INSERT idempotent (l'index unique protège contre les courses)
    const now = new Date();
    const dueAt = new Date(now.getTime() + 30 * 24 * 3600 * 1000);
    const invoiceNumber = await this.generateInvoiceNumber(now);

    const inserted = await this.dataSource.query(
      `INSERT INTO mazadtn.bailiff_invoices
         (invoice_number, invoice_type, status, sale_id, lot_id, pv_id,
          bailiff_id, bailiff_office_id, fee_rule_id, currency,
          base_amount, fee_percent, subtotal_amount, tax_rate, tax_amount,
          total_amount, mazadtn_commission_amount, bailiff_net_amount,
          idempotency_key, metadata, issued_at, due_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL AND deleted_at IS NULL
       DO NOTHING
       RETURNING *`,
      [
        invoiceNumber,
        input.invoiceType,
        BailiffInvoiceStatus.ISSUED,
        input.saleId ?? null,
        input.lotId ?? null,
        input.pvId ?? null,
        input.bailiffId,
        input.bailiffOfficeId ?? null,
        amounts.feeRuleId,
        'TND',
        String(input.baseAmount ?? 0),
        String(amounts.feePercent),
        String(amounts.subtotal),
        String(amounts.taxRate),
        String(amounts.taxAmount),
        String(amounts.total),
        String(amounts.mazadtnCommission),
        String(amounts.bailiffNet),
        idempotencyKey,
        input.metadata ? JSON.stringify(input.metadata) : null,
        now.toISOString(),
        dueAt.toISOString(),
        input.createdBy ?? null,
      ],
    );

    // course gagnée par un autre process → relire l'existante
    if (!inserted?.length) {
      const raced = await this.findByIdempotencyKey(idempotencyKey);
      if (raced) return raced;
      this.logger.warn(`INSERT returned nothing and no existing row for ${idempotencyKey}`);
      return null;
    }

    const invoice = inserted[0];

    // 4) mouvement wallet (crédit honoraires émis) — best-effort, idempotent
    await this.wallet.recordTransaction({
      bailiffId: input.bailiffId,
      bailiffOfficeId: input.bailiffOfficeId ?? null,
      transactionType: BailiffWalletTransactionType.INVOICE_CREATED,
      amount: amounts.bailiffNet,
      invoiceId: String(invoice.id),
      description: `Honoraires ${input.invoiceType} (facture ${invoiceNumber})`,
      idempotencyKey: `wtx|invoice_created|${invoice.id}`,
    });

    // 5) audit hash-chain (best-effort) — lie audit_log_id + current_hash à la facture
    await this.recordAudit(invoice, input, amounts);

    // 6) PDF bilingue FR/AR (fire-and-forget, best-effort) — pdf_s3_key + pdf_sha256
    this.pdfService?.generateAndStoreFireAndForget(String(invoice.id));

    this.logger.log(`invoice created ${invoiceNumber} (${input.invoiceType}) bailiff=${input.bailiffId.slice(0, 8)}`);
    return invoice;
  }

  /**
   * Enregistre l'événement BAILIFF_INVOICE_ISSUED dans la chaîne d'audit
   * SHA-256, et relie audit_log_id + current_hash à la facture (preuve).
   * Best-effort : un échec d'audit ne casse jamais la facture.
   */
  private async recordAudit(invoice: any, input: CreateInvoiceInput, amounts: any): Promise<void> {
    if (!this.chain) return;
    try {
      const res = await this.chain.writeChainedLog({
        action: 'BAILIFF_INVOICE_ISSUED',
        entityType: 'bailiff_invoice',
        entityId: String(invoice.id),
        entityLabel: invoice.invoice_number,
        actorId: input.actorId ?? input.createdBy ?? input.bailiffId,
        actorRole: input.actorRole ?? 'bailiff',
        actorEmail: input.actorEmail ?? null,
        category: 'billing',
        severity: 'MEDIUM',
        newStatus: BailiffInvoiceStatus.ISSUED,
        snapshotAfter: {
          invoiceNumber: invoice.invoice_number,
          invoiceType: input.invoiceType,
          status: BailiffInvoiceStatus.ISSUED,
          total: amounts.total,
        },
        metadata: {
          saleId: input.saleId ?? null,
          lotId: input.lotId ?? null,
          invoiceType: input.invoiceType,
          bailiffId: input.bailiffId,
          subtotal: amounts.subtotal,
          taxAmount: amounts.taxAmount,
          totalAmount: amounts.total,
          bailiffNet: amounts.bailiffNet,
          idempotencyKey: this.buildIdempotencyKey(input),
        },
      });
      await this.dataSource.query(
        `UPDATE mazadtn.bailiff_invoices
         SET audit_log_id = $2, current_hash = $3, updated_at = NOW()
         WHERE id = $1`,
        [String(invoice.id), res.id, res.currentHash],
      );
      invoice.audit_log_id = res.id;
      invoice.current_hash = res.currentHash;
    } catch (e: any) {
      this.logger.warn(`recordAudit error (non-fatal): ${e?.message}`);
    }
  }

  /**
   * Hook fire-and-forget pour un événement unique (LEGAL_VALIDATION, OFFICIAL_PV...).
   * RÈGLE ABSOLUE : gate sur le flag, ne jamais await, ne jamais bloquer le workflow.
   * Si le flag est OFF ou bailiffId absent → no-op. Toute erreur est avalée (log).
   */
  emitForEventFireAndForget(input: CreateInvoiceInput): void {
    if (!this.config.enabled) return;
    if (!input.bailiffId) return;
    this.createInvoiceForEvent(input).catch((e: any) => {
      this.logger.error('BAILIFF_INVOICE_GENERATION_FAILED', {
        invoiceType: input.invoiceType,
        saleId: input.saleId ?? null,
        error: e?.message,
      });
    });
  }

  /**
   * Hook fire-and-forget LOT_CERTIFICATION : une facture par lot de la vente.
   * Gate sur le flag. Idempotent (clé inclut lot_id). Ne bloque jamais.
   */
  emitLotCertificationsFireAndForget(args: {
    saleId: string;
    bailiffId: string;
    bailiffOfficeId?: string | null;
    actorId?: string | null;
    actorRole?: string | null;
    actorEmail?: string | null;
  }): void {
    if (!this.config.enabled) return;
    if (!args.bailiffId || !args.saleId) return;
    void (async () => {
      const lots = await this.dataSource.query(
        `SELECT id FROM mazadtn.lots WHERE sale_id = $1`,
        [args.saleId],
      );
      for (const lot of lots ?? []) {
        await this.createInvoiceForEvent({
          invoiceType: BailiffInvoiceType.LOT_CERTIFICATION,
          saleId: args.saleId,
          lotId: String(lot.id),
          bailiffId: args.bailiffId,
          bailiffOfficeId: args.bailiffOfficeId ?? null,
          lotCount: 1,
          actorId: args.actorId,
          actorRole: args.actorRole,
          actorEmail: args.actorEmail,
        });
      }
    })().catch((e: any) => {
      this.logger.error('BAILIFF_LOT_CERTIFICATION_FAILED', {
        saleId: args.saleId,
        error: e?.message,
      });
    });
  }

  async findByIdempotencyKey(key: string): Promise<any | null> {
    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_invoices
       WHERE idempotency_key = $1 AND deleted_at IS NULL LIMIT 1`,
      [key],
    );
    return rows?.length ? rows[0] : null;
  }

  /** Insère le barème global par défaut (cahier §5) si absent. Idempotent. */
  async seedDefaultFeeRules(createdBy: string | null = null): Promise<number> {
    let created = 0;
    const vat = this.config.defaultVatPercent;
    for (const [serviceType, def] of Object.entries(DEFAULT_FEE)) {
      const exists = await this.dataSource.query(
        `SELECT 1 FROM mazadtn.bailiff_fee_rules
         WHERE service_type = $1 AND bailiff_id IS NULL AND bailiff_office_id IS NULL
           AND is_active = true AND deleted_at IS NULL LIMIT 1`,
        [serviceType],
      );
      if (exists?.length) continue;
      await this.dataSource.query(
        `INSERT INTO mazadtn.bailiff_fee_rules
           (service_type, pricing_mode, fixed_amount, tax_rate, is_active, effective_from, created_by)
         VALUES ($1,$2,$3,$4,true,NOW(),$5)`,
        [serviceType, def.mode, String(def.fixed), String(vat), createdBy],
      );
      created++;
    }
    if (created) this.logger.log(`seeded ${created} default fee rules`);
    return created;
  }

  // ═══════════════════════ LECTURES — scoping huissier ═══════════════════════

  /** Factures de l'huissier courant uniquement (filtres status/type). */
  async listForBailiff(bailiffId: string, q: { status?: string; type?: string } = {}): Promise<any[]> {
    const where: string[] = ['bailiff_id = $1', 'deleted_at IS NULL'];
    const params: any[] = [bailiffId];
    if (q.status) { params.push(q.status); where.push(`status = $${params.length}`); }
    if (q.type) { params.push(q.type); where.push(`invoice_type = $${params.length}`); }
    return this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_invoices WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 200`,
      params,
    );
  }

  /** Une facture — 404 si absente, 403 si elle n'appartient pas à l'huissier (pas de cross-bailiff). */
  async getForBailiff(bailiffId: string, id: string): Promise<any> {
    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_invoices WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [id],
    );
    if (!rows?.length) throw new NotFoundException('Facture introuvable.');
    if (String(rows[0].bailiff_id) !== String(bailiffId)) {
      throw new ForbiddenException('Accès refusé à cette facture.');
    }
    return rows[0];
  }

  async getWalletForBailiff(bailiffId: string): Promise<any> {
    await this.wallet.ensureWallet(bailiffId);
    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_wallets WHERE bailiff_id = $1 LIMIT 1`, [bailiffId],
    );
    return rows?.[0] ?? null;
  }

  async getWalletTransactions(bailiffId: string): Promise<any[]> {
    return this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_wallet_transactions WHERE bailiff_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [bailiffId],
    );
  }

  /** KPIs du tableau de bord financier huissier. */
  async summaryForBailiff(bailiffId: string): Promise<any> {
    const rows = await this.dataSource.query(
      `SELECT
         COUNT(*)::int AS total_count,
         COALESCE(SUM(total_amount),0)::text AS total_amount,
         COUNT(*) FILTER (WHERE status='PAID')::int AS paid_count,
         COUNT(*) FILTER (WHERE status IN ('ISSUED','PARTIALLY_PAID','OVERDUE'))::int AS pending_count,
         COUNT(*) FILTER (WHERE status='CANCELLED')::int AS cancelled_count,
         COALESCE(SUM(total_amount) FILTER (WHERE status='PAID'),0)::text AS paid_amount,
         COALESCE(SUM(total_amount) FILTER (WHERE status IN ('ISSUED','PARTIALLY_PAID','OVERDUE')),0)::text AS outstanding_amount,
         COALESCE(SUM(total_amount) FILTER (WHERE status<>'CANCELLED' AND date_trunc('month',created_at)=date_trunc('month',NOW())),0)::text AS month_amount
       FROM mazadtn.bailiff_invoices WHERE bailiff_id = $1 AND deleted_at IS NULL`,
      [bailiffId],
    );
    return rows?.[0] ?? {};
  }

  // ═══════════════════════ ADMIN ═══════════════════════

  async adminList(q: { status?: string; type?: string; bailiffId?: string } = {}): Promise<any[]> {
    const where: string[] = ['deleted_at IS NULL'];
    const params: any[] = [];
    if (q.bailiffId) { params.push(q.bailiffId); where.push(`bailiff_id = $${params.length}`); }
    if (q.status) { params.push(q.status); where.push(`status = $${params.length}`); }
    if (q.type) { params.push(q.type); where.push(`invoice_type = $${params.length}`); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_invoices ${clause} ORDER BY created_at DESC LIMIT 500`,
      params,
    );
  }

  async adminGet(id: string): Promise<any> {
    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_invoices WHERE id = $1 AND deleted_at IS NULL LIMIT 1`, [id],
    );
    if (!rows?.length) throw new NotFoundException('Facture introuvable.');
    return rows[0];
  }

  async listFeeRules(): Promise<any[]> {
    return this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_fee_rules WHERE deleted_at IS NULL ORDER BY service_type, effective_from DESC`,
    );
  }

  async listPayments(q: { bailiffId?: string } = {}): Promise<any[]> {
    const where: string[] = ['deleted_at IS NULL'];
    const params: any[] = [];
    if (q.bailiffId) { params.push(q.bailiffId); where.push(`bailiff_id = $${params.length}`); }
    return this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_payments WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 500`,
      params,
    );
  }

  async listWallets(): Promise<any[]> {
    return this.dataSource.query(`SELECT * FROM mazadtn.bailiff_wallets ORDER BY updated_at DESC LIMIT 500`);
  }

  /** Crée un barème (clôt l'ancien actif du même scope). Audit BAILIFF_FEE_RULE_CREATED. */
  async createFeeRule(dto: any, actor: any): Promise<any> {
    const serviceType = String(dto.serviceType || dto.invoiceType);
    const bailiffId = dto.bailiffId ?? null;
    const officeId = dto.bailiffOfficeId ?? null;
    // clôt l'ancien actif du même scope (historique, jamais DELETE)
    await this.dataSource.query(
      `UPDATE mazadtn.bailiff_fee_rules SET effective_to = NOW(), is_active = false, updated_at = NOW()
       WHERE service_type = $1 AND is_active = true AND effective_to IS NULL AND deleted_at IS NULL
         AND bailiff_id IS NOT DISTINCT FROM $2 AND bailiff_office_id IS NOT DISTINCT FROM $3`,
      [serviceType, bailiffId, officeId],
    );
    const rows = await this.dataSource.query(
      `INSERT INTO mazadtn.bailiff_fee_rules
         (service_type, bailiff_id, bailiff_office_id, pricing_mode, fixed_amount, percentage_rate,
          tax_rate, min_amount, max_amount, is_active, effective_from, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,NOW(),$10) RETURNING *`,
      [
        serviceType, bailiffId, officeId, dto.pricingMode || 'FIXED',
        dto.fixedAmount != null ? String(dto.fixedAmount) : null,
        dto.percentageRate != null ? String(dto.percentageRate) : null,
        String(dto.taxRate ?? this.config.defaultVatPercent),
        dto.minAmount != null ? String(dto.minAmount) : null,
        dto.maxAmount != null ? String(dto.maxAmount) : null,
        actor?.sub ?? actor?.id ?? null,
      ],
    );
    const rule = rows[0];
    await this.auditAction('BAILIFF_FEE_RULE_CREATED', 'bailiff_fee_rule', rule.id, null, actor, {
      serviceType, bailiffId, pricingMode: rule.pricing_mode, fixedAmount: rule.fixed_amount,
    });
    return rule;
  }

  /** Enregistre un paiement → recalcule statut (PARTIALLY_PAID/PAID) + wallet + audit. */
  async recordPayment(invoiceId: string, dto: any, actor: any): Promise<any> {
    const inv = (await this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_invoices WHERE id = $1 AND deleted_at IS NULL LIMIT 1`, [invoiceId],
    ))?.[0];
    if (!inv) throw new NotFoundException('Facture introuvable.');
    if (inv.status === 'CANCELLED') throw new BadRequestException('Facture annulée : paiement impossible.');
    const amount = Number(dto.amount);
    if (!(amount > 0)) throw new BadRequestException('Montant de paiement invalide.');

    const pay = (await this.dataSource.query(
      `INSERT INTO mazadtn.bailiff_payments
         (invoice_id, bailiff_id, amount, currency, payment_method, payment_reference, status, recorded_by, payment_date)
       VALUES ($1,$2,$3,$4,$5,$6,'RECORDED',$7,NOW()) RETURNING *`,
      [invoiceId, inv.bailiff_id, String(amount), inv.currency, dto.method || 'BANK_TRANSFER', dto.reference ?? null, actor?.sub ?? actor?.id ?? null],
    ))?.[0];

    const paidRows = await this.dataSource.query(
      `SELECT COALESCE(SUM(amount),0) AS s FROM mazadtn.bailiff_payments WHERE invoice_id = $1 AND status = 'RECORDED'`,
      [invoiceId],
    );
    const paidSum = Number(paidRows?.[0]?.s ?? 0);
    const total = Number(inv.total_amount);
    const newStatus = paidSum >= total ? 'PAID' : (paidSum > 0 ? 'PARTIALLY_PAID' : inv.status);
    await this.dataSource.query(
      `UPDATE mazadtn.bailiff_invoices
       SET status = $2, paid_at = CASE WHEN $2 = 'PAID' THEN NOW() ELSE paid_at END, updated_at = NOW()
       WHERE id = $1`,
      [invoiceId, newStatus],
    );

    await this.wallet.recordTransaction({
      bailiffId: inv.bailiff_id,
      transactionType: BailiffWalletTransactionType.PAYMENT_RECEIVED,
      amount,
      invoiceId,
      paymentId: String(pay.id),
      description: `Paiement facture ${inv.invoice_number}`,
      idempotencyKey: `wtx|payment|${pay.id}`,
    });
    await this.auditAction('BAILIFF_PAYMENT_RECEIVED', 'bailiff_payment', String(pay.id), inv.status, actor, {
      invoiceId, amount, method: dto.method, newStatus,
    });
    return { payment: pay, invoiceStatus: newStatus };
  }

  /** Annule une facture (statut CANCELLED, jamais DELETE). Audit + débit wallet. */
  async cancelInvoice(id: string, reason: string, actor: any): Promise<any> {
    const inv = (await this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_invoices WHERE id = $1 AND deleted_at IS NULL LIMIT 1`, [id],
    ))?.[0];
    if (!inv) throw new NotFoundException('Facture introuvable.');
    if (inv.status === 'CANCELLED') return inv; // idempotent
    if (inv.status === 'PAID') throw new BadRequestException('Facture payée : annulation interdite (créer un avoir).');

    await this.dataSource.query(
      `UPDATE mazadtn.bailiff_invoices
       SET status = 'CANCELLED', cancelled_at = NOW(), cancellation_reason = $2, updated_at = NOW()
       WHERE id = $1`,
      [id, reason],
    );
    // débit du net précédemment crédité (annulation)
    await this.wallet.recordTransaction({
      bailiffId: inv.bailiff_id,
      transactionType: BailiffWalletTransactionType.MANUAL_ADJUSTMENT,
      amount: Number(inv.bailiff_net_amount),
      invoiceId: id,
      description: `Annulation facture ${inv.invoice_number}`,
      idempotencyKey: `wtx|cancel|${id}`,
    });
    await this.auditAction('BAILIFF_INVOICE_CANCELLED', 'bailiff_invoice', id, inv.status, actor, {
      reason, invoiceNumber: inv.invoice_number,
    });
    return { ...inv, status: 'CANCELLED', cancellation_reason: reason };
  }

  /** Facture manuelle (admin) — type MANUAL_SERVICE par défaut. */
  async createManualInvoice(dto: any, actor: any): Promise<any> {
    if (!dto.bailiffId) throw new BadRequestException('bailiffId requis.');
    return this.createInvoiceForEvent({
      invoiceType: dto.invoiceType || 'MANUAL_SERVICE',
      saleId: dto.saleId ?? null,
      lotId: dto.lotId ?? null,
      bailiffId: dto.bailiffId,
      baseAmount: dto.baseAmount,
      createdBy: actor?.sub ?? actor?.id ?? null,
      actorId: actor?.sub ?? actor?.id ?? null,
      actorRole: actor?.role ?? 'admin',
      actorEmail: actor?.email ?? null,
      metadata: { manual: true, note: dto.note ?? null },
    });
  }

  /** Helper audit best-effort pour les actions admin. */
  private async auditAction(
    action: string,
    entityType: string,
    entityId: string,
    previousStatus: string | null,
    actor: any,
    metadata: Record<string, any>,
  ): Promise<void> {
    if (!this.chain) return;
    try {
      await this.chain.writeChainedLog({
        action,
        entityType,
        entityId,
        actorId: actor?.sub ?? actor?.id ?? null,
        actorRole: actor?.role ?? null,
        actorEmail: actor?.email ?? null,
        category: 'billing',
        severity: action.includes('CANCELLED') ? 'HIGH' : 'MEDIUM',
        previousStatus,
        metadata,
      });
    } catch (e: any) {
      this.logger.warn(`auditAction ${action} error (non-fatal): ${e?.message}`);
    }
  }
}
