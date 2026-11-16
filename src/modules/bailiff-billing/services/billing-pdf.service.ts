/**
 * BillingPdfService — génération + archivage du PDF facture bilingue FR/AR.
 *
 * Autonome (n'utilise pas PdfGenerationService, couplé au PV) :
 *   1. renderHtml: remplit le template embarqué (INVOICE_TEMPLATE_HTML)
 *   2. generatePdfBuffer: Puppeteer (Chromium) → fallback pdfkit (texte FR)
 *   3. archiveToS3: best-effort vers BAILIFF_BILLING_S3_BUCKET (AES-256)
 *   4. UPDATE bailiff_invoices.pdf_s3_key + pdf_sha256
 *
 * RÈGLE : best-effort. Un échec PDF/S3 ne casse jamais la facture (déjà committée).
 */
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as crypto from 'crypto';
import { BillingConfigService } from './billing-config.service';
import { INVOICE_TEMPLATE_HTML } from '../templates/invoice-template';

const TYPE_FR: Record<string, string> = {
  LEGAL_VALIDATION: 'Validation juridique',
  OFFICIAL_PV: 'Procès-verbal officiel',
  SALE_SUPERVISION: 'Supervision de vente',
  JUDICIAL_SALE: 'Vente judiciaire',
  LOT_CERTIFICATION: 'Certification de lot',
  CANCELLATION_REVIEW: "Revue d'annulation",
  MANUAL_SERVICE: 'Prestation manuelle',
};
const TYPE_AR: Record<string, string> = {
  LEGAL_VALIDATION: 'مصادقة قانونية',
  OFFICIAL_PV: 'محضر رسمي',
  SALE_SUPERVISION: 'الإشراف على البيع',
  JUDICIAL_SALE: 'بيع قضائي',
  LOT_CERTIFICATION: 'شهادة قطعة',
  CANCELLATION_REVIEW: 'مراجعة إلغاء',
  MANUAL_SERVICE: 'خدمة يدوية',
};
const STATUS_FR: Record<string, string> = {
  DRAFT: 'Brouillon', ISSUED: 'Émise', PAID: 'Payée',
  PARTIALLY_PAID: 'Partiellement payée', OVERDUE: 'En retard', CANCELLED: 'Annulée',
};
const STATUS_AR: Record<string, string> = {
  DRAFT: 'مسودة', ISSUED: 'صادرة', PAID: 'مدفوعة',
  PARTIALLY_PAID: 'مدفوعة جزئيا', OVERDUE: 'متأخرة', CANCELLED: 'ملغاة',
};

export interface BillingPdfResult {
  buffer: Buffer;
  sha256: string;
  s3Key: string | null;
  engine: string;
}

@Injectable()
export class BillingPdfService {
  private readonly logger = new Logger(BillingPdfService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: BillingConfigService,
  ) {}

  private esc(v: any): string {
    return String(v ?? '—')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** Remplit le template HTML avec les données d'une ligne bailiff_invoices. */
  async renderHtml(invoice: any): Promise<string> {
    // Nom huissier (best-effort)
    let bailiffName = '—';
    try {
      const rows = await this.dataSource.query(
        `SELECT first_name, last_name, email FROM mazadtn.users WHERE id = $1 LIMIT 1`,
        [invoice.bailiff_id],
      );
      if (rows?.length) {
        const r = rows[0];
        bailiffName = [r.first_name, r.last_name].filter(Boolean).join(' ') || r.email || '—';
      }
    } catch { /* best-effort */ }

    // Référence vente (best-effort)
    let saleRef = invoice.sale_id ? String(invoice.sale_id).slice(0, 8) : '—';
    try {
      if (invoice.sale_id) {
        const rf = await this.dataSource.query(
          `SELECT concat('V-', lpad(sale_number::text, 4, '0')) AS reference
           FROM mazadtn.sale_references WHERE sale_id = $1 LIMIT 1`,
          [invoice.sale_id],
        );
        if (rf?.length && rf[0].reference) saleRef = rf[0].reference;
      }
    } catch { /* best-effort */ }

    const type = String(invoice.invoice_type);
    const status = String(invoice.status);
    const issuedAt = invoice.issued_at
      ? new Date(invoice.issued_at).toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);

    const map: Record<string, string> = {
      INVOICE_NUMBER: invoice.invoice_number,
      INVOICE_NUMBER_AR: invoice.invoice_number,
      ISSUED_AT: issuedAt,
      BAILIFF_NAME: bailiffName,
      FISCAL_ID: invoice.metadata?.fiscalId || '—',
      SALE_REF: saleRef,
      LOT_REF: invoice.lot_id ? String(invoice.lot_id).slice(0, 8) : '—',
      SERVICE_TYPE_FR: TYPE_FR[type] || type,
      SERVICE_TYPE_AR: TYPE_AR[type] || type,
      STATUS_FR: STATUS_FR[status] || status,
      STATUS_AR: STATUS_AR[status] || status,
      PAYMENT_REF: invoice.payment_reference || '—',
      SUBTOTAL: fmt(invoice.subtotal_amount),
      VAT_PERCENT: fmt(invoice.tax_rate),
      VAT_AMOUNT: fmt(invoice.tax_amount),
      COMMISSION: fmt(invoice.mazadtn_commission_amount),
      NET: fmt(invoice.bailiff_net_amount),
      TOTAL: fmt(invoice.total_amount),
      CURRENCY: invoice.currency || 'TND',
      CURRENT_HASH: invoice.current_hash || 'N/A',
    };

    let html = INVOICE_TEMPLATE_HTML;
    for (const [k, v] of Object.entries(map)) {
      html = html.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), this.esc(v));
    }
    return html;
  }

  /** Génère le buffer PDF. Puppeteer si dispo, sinon fallback pdfkit (texte). */
  async generatePdfBuffer(html: string): Promise<{ buffer: Buffer; engine: string }> {
    if (this.config.pdfEngine === 'puppeteer') {
      try {
        return await this.renderWithPuppeteer(html);
      } catch (e: any) {
        this.logger.warn(`[invoice-pdf] puppeteer KO (${e?.message}) → fallback pdfkit`);
      }
    }
    return this.renderWithPdfkit(html);
  }

  private async renderWithPuppeteer(html: string): Promise<{ buffer: Buffer; engine: string }> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const puppeteer = require('puppeteer-core');
    const browser = await puppeteer.launch({
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--single-process'],
    });
    try {
      const page = await browser.newPage();
      await page.setDefaultNavigationTimeout(15000);
      await page.setContent(html, { waitUntil: 'networkidle0', timeout: 15000 });
      const pdf = await page.pdf({ format: 'A4', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
      return { buffer: Buffer.from(pdf), engine: 'puppeteer' };
    } finally {
      await browser.close().catch(() => {});
    }
  }

  private async renderWithPdfkit(html: string): Promise<{ buffer: Buffer; engine: string }> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const PDFDocument = require('pdfkit');
    const text = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return new Promise((resolve, reject) => {
      try {
        const doc = new PDFDocument({ size: 'A4', margins: { top: 50, bottom: 50, left: 50, right: 50 } });
        const chunks: Buffer[] = [];
        doc.on('data', (c: Buffer) => chunks.push(c));
        doc.on('error', reject);
        doc.on('end', () => resolve({ buffer: Buffer.concat(chunks), engine: 'pdfkit' }));
        doc.fontSize(14).text('Facture huissier MazadTN', { align: 'center' });
        doc.moveDown().fontSize(9).text(text.slice(0, 3000));
        doc.end();
      } catch (e) { reject(e); }
    });
  }

  /** Archive best-effort vers S3 (bucket dédié facturation). Retourne la clé ou null. */
  private async archiveToS3(buffer: Buffer, invoice: any, sha256: string): Promise<string | null> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
      // DEV : si S3_ENDPOINT est posé (MinIO), on cible cet endpoint en path-style.
      // PROD : absent → comportement AWS S3 régional inchangé.
      const _s3cfg: any = { region: process.env.AWS_REGION || 'eu-west-3' };
      if (process.env.S3_ENDPOINT) {
        _s3cfg.endpoint = process.env.S3_ENDPOINT;
        _s3cfg.forcePathStyle =
          (process.env.S3_FORCE_PATH_STYLE || 'true').toLowerCase() === 'true';
      }
      const s3 = new S3Client(_s3cfg);
      const d = invoice.issued_at ? new Date(invoice.issued_at) : new Date();
      const key = `bailiff-invoices/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${invoice.invoice_number}.pdf`;
      await s3.send(new PutObjectCommand({
        Bucket: this.config.s3Bucket,
        Key: key,
        Body: buffer,
        ContentType: 'application/pdf',
        ServerSideEncryption: 'AES256',
        Metadata: {
          'invoice-number': String(invoice.invoice_number),
          'invoice-type': String(invoice.invoice_type),
          'sale-id': String(invoice.sale_id || ''),
          'bailiff-id': String(invoice.bailiff_id || ''),
          'pdf-sha256': sha256,
          platform: 'mazadtn',
        },
      }));
      return key;
    } catch (e: any) {
      this.logger.warn(`[invoice-pdf] S3 archive KO (non-fatal): ${e?.message}`);
      return null;
    }
  }

  /**
   * Génère + archive le PDF d'une facture et met à jour pdf_s3_key + pdf_sha256.
   * Retourne le buffer (pour download direct) même si l'archivage S3 échoue.
   */
  async generateAndStore(invoiceId: string): Promise<BillingPdfResult | null> {
    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.bailiff_invoices WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
      [invoiceId],
    );
    if (!rows?.length) {
      this.logger.warn(`[invoice-pdf] facture introuvable: ${invoiceId}`);
      return null;
    }
    const invoice = rows[0];
    const html = await this.renderHtml(invoice);
    const { buffer, engine } = await this.generatePdfBuffer(html);
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const s3Key = await this.archiveToS3(buffer, invoice, sha256);

    await this.dataSource.query(
      `UPDATE mazadtn.bailiff_invoices
       SET pdf_s3_key = $2, pdf_sha256 = $3, updated_at = NOW()
       WHERE id = $1`,
      [invoiceId, s3Key, sha256],
    );
    this.logger.log(`[invoice-pdf] ${invoice.invoice_number} engine=${engine} sha256=${sha256.slice(0, 16)}… s3=${s3Key ? 'ok' : 'none'}`);
    return { buffer, sha256, s3Key, engine };
  }

  /** Version fire-and-forget (gate flag), appelée après création de facture. */
  generateAndStoreFireAndForget(invoiceId: string): void {
    if (!this.config.enabled) return;
    this.generateAndStore(invoiceId).catch((e: any) => {
      this.logger.error('BAILIFF_INVOICE_PDF_FAILED', { invoiceId, error: e?.message });
    });
  }
}

function fmt(v: any): string {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n.toFixed(3) : '0.000';
}
