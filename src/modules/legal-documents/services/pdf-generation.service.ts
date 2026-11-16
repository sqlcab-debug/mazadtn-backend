/**
 * PdfGenerationService — PDF Bilingue Arabe / Français
 * (Sprint legal-documents 2026-05-27)
 *
 * Génère le PDF officiel bilingue du Procès-Verbal Numérique d'Huissier :
 *   - Page 1 : Arabe RTL (النسخة القانونية المعتمدة)
 *   - Page 2 : Français (version informative)
 *
 * MOTEUR DE RENDU (par ordre de priorité) :
 *  1. Puppeteer (Chromium headless) → rendu HTML parfait pour l'arabe RTL
 *     Requiert PUPPETEER_EXECUTABLE_PATH défini (Chromium installé via apt/apk)
 *  2. pdfkit (fallback) → PDF minimal si Puppeteer indisponible
 *     Note : pdfkit ne gère pas l'arabe RTL — PDF non bilingue en fallback
 *
 * SAFE MODE : si tout échoue → PDF texte minimal (document traçable en DB)
 *
 * Footer OBLIGATOIRE arabe  : "النسخة العربية هي النسخة القانونية المعتمدة"
 * Footer OBLIGATOIRE français : "La version arabe fait foi juridiquement."
 *
 * L'HTML template est lu depuis :
 *   src/modules/legal-documents/templates/pv-bilingual.template.html
 */
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { QrCodeService } from './qr-code.service';
import { LegalDocumentsConfigService } from './legal-documents-config.service';
import {
  LegalDocumentActionType,
  LEGAL_DOCUMENT_ACTION_LABELS,
} from '../entities/legal-document.entity';

export interface PdfDocumentInput {
  documentNumber: string;
  documentNumberAr: string; // Format arabe: م.إ-مزاد تونس-2026-000000
  documentId?: string | null; // PV 2.0 — UUID du document (certificat d'authenticité)
  actionType: LegalDocumentActionType;
  qrToken: string;
  generatedAt: Date;

  actor: {
    id: string;
    role: string;
    civility?: string | null; // PV 2.0 — « Maître » pour l'huissier, sinon null
    email?: string | null;
    name?: string | null;
    // Identité professionnelle de l'huissier (depuis bailiff_offices)
    officeName?: string | null;
    lawyerCardNumber?: string | null;
    officeCity?: string | null;
    officeGovernorate?: string | null;
    officePhone?: string | null;
    officeAddress?: string | null;
  };

  sale?: {
    id: string;
    title: string;
    reference?: string | null;
    status: string;
    saleType?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
    sellerName?: string | null;
    depositAmount?: number | null;
    lotsCount?: number;
  } | null;

  legalReview?: {
    id: string;
    status: string;
    bailiffId?: string | null;
    notes?: string | null;
    assignedAt?: string | null;
    publishedAt?: string | null;
  } | null;

  /**
   * F0.2 — Bloc financier officiel issu du Financial Settlement (LOCKED).
   * null si FINANCIAL_SETTLEMENT_ENGINE_ENABLED=false → section masquée (PV inchangé).
   */
  financial?: {
    adjudicationPrice: number;
    platformCommissionTtc: number;
    bailiffCommissionTtc: number;
    sellerNetAmount: number;
    vatRate: number;
    currency: string;
    vatNote: string;
    settlementId: string;
    settlementDate: string;
    settlementStatus: string;
    settlementVersion?: string;
  } | null;

  /** F0.2 — Hash documentaire financier (SHA-256). */
  pvHash?: string | null;

  proofs: {
    previousHash: string | null;
    currentHash: string | null;
    signatureId: string | null;
    signatureAlgorithm: string;
    payloadHash?: string | null;
    publicKeyFingerprint?: string | null;
  };

  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface PdfGenerationResult {
  buffer: Buffer;
  sha256: string;
  pageCount: number;
  engine: 'puppeteer' | 'pdfkit' | 'fallback';
}

/** Traductions arabe des types d'action */
const ACTION_LABELS_AR: Record<LegalDocumentActionType, string> = {
  sale_publication: 'نشر وتفعيل المزاد',
  bailiff_assignment: 'تعيين العدل المنفذ',
  legal_resubmit: 'المصادقة القانونية من قِبَل العدل المنفذ',
  sale_rejection: 'رفض المزاد من قِبَل العدل',
  cancellation_approved: 'قبول طلب الإلغاء',
  cancellation_rejected: 'رفض طلب الإلغاء',
  bailiff_decision: 'قرار العدل المنفذ بشأن الإلغاء',
  sale_freeze: 'تجميد المزاد',
  sale_reopen: 'إعادة فتح المزاد',
};

/** Traductions arabe des rôles */
const ROLE_LABELS_AR: Record<string, string> = {
  bailiff: 'عدل منفذ',
  huissier: 'عدل منفذ',
  auctioneer: 'عدل منفذ',
  supervisor: 'مشرف قانوني',
  admin: 'مدير النظام',
  super_admin: 'مدير عام',
  seller: 'بائع',
};

/**
 * PV 2.0 — Base légale (libellés configurables).
 * Override possible via env LEGAL_DOCUMENTS_LEGAL_BASIS_JSON (tableau [{fr,ar}]),
 * sinon valeurs par défaut ci-dessous. Aucune donnée métier inventée : ce sont
 * les fondements réglementaires/contractuels du mandat.
 */
const DEFAULT_LEGAL_BASIS: { fr: string; ar: string }[] = [
  {
    fr: "Conditions Générales d'Utilisation de la plateforme MAZADTN",
    ar: 'الشروط العامة لاستخدام منصة مزاد تونس',
  },
  {
    fr: 'Règlement des ventes aux enchères de la plateforme MAZADTN',
    ar: 'لائحة البيوع بالمزاد العلني لمنصة مزاد تونس',
  },
  {
    fr: "Mandat de validation juridique confié à l'Huissier de Justice",
    ar: 'التفويض بالمصادقة القانونية المُسند إلى العدل المنفذ',
  },
  {
    fr: 'Réglementation tunisienne applicable aux ventes aux enchères',
    ar: 'التشريع التونسي المنطبق على البيوع بالمزاد العلني',
  },
];

function loadLegalBasis(): { fr: string; ar: string }[] {
  const raw = process.env.LEGAL_DOCUMENTS_LEGAL_BASIS_JSON;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch {
      /* fallback défauts */
    }
  }
  return DEFAULT_LEGAL_BASIS;
}

/** Traductions arabe des statuts de vente */
const SALE_STATUS_AR: Record<string, string> = {
  pending: 'قيد الانتظار',
  preparation: 'قيد الإعداد',
  upcoming: 'قادمة',
  active: 'نشطة',
  closed: 'مغلقة',
  cancelled: 'ملغاة',
  published: 'منشورة',
  rejected: 'مرفوضة',
};

@Injectable()
export class PdfGenerationService implements OnModuleInit {
  private readonly logger = new Logger(PdfGenerationService.name);
  private readonly templatePath: string;

  constructor(
    private readonly qrCodeService: QrCodeService,
    private readonly config: LegalDocumentsConfigService,
  ) {
    this.templatePath = path.join(
      __dirname,
      '..',
      'templates',
      'pv-bilingual.template.html',
    );
  }

  /**
   * P0-9 — Fail-fast au démarrage : en mode fail-closed (prod) avec PV bilingue
   * activé, refuser de démarrer si le moteur capable de rendre l'arabe RTL
   * (puppeteer + Chromium) n'est pas réellement disponible. Évite de produire
   * silencieusement des PV non conformes (page arabe officielle manquante).
   */
  async onModuleInit(): Promise<void> {
    if (
      !(
        this.config.enabled &&
        this.config.failClosedOnArabicLoss &&
        this.config.bilingualEnabled
      )
    ) {
      return; // PV désactivé, ou mode dev/fallback autorisé → pas de garde au boot
    }
    const engine = this.config.pdfEngine;
    if (engine === 'pdfkit') {
      throw new Error(
        "[P0-9] LEGAL_DOCUMENTS_PDF_ENGINE=pdfkit ne peut pas rendre l'arabe RTL en production. Utilisez puppeteer + Chromium.",
      );
    }
    const chromium = this.config.chromiumPath;
    if (!fs.existsSync(chromium)) {
      throw new Error(
        `[P0-9] Chromium introuvable (${chromium}) — requis pour le PV bilingue arabe en production. Installez Chromium ou définissez PUPPETEER_EXECUTABLE_PATH.`,
      );
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('puppeteer-core');
    } catch {
      throw new Error(
        '[P0-9] puppeteer-core non installé — requis pour le PV bilingue arabe en production.',
      );
    }
    this.logger.log(
      '[PDF][P0-9] Moteur arabe (puppeteer + Chromium) vérifié au démarrage.',
    );
  }

  /**
   * Génère le PDF bilingue du PV.
   * En mode fail-closed (prod), NE retombe PAS silencieusement sur un PDF texte
   * sans arabe : lève une violation de conformité explicite et auditée.
   */
  async generatePv(input: PdfDocumentInput): Promise<PdfGenerationResult> {
    const engine = this.config.pdfEngine;

    // P0-9 : pdfkit ne rend pas l'arabe RTL. En fail-closed bilingue → refus.
    if (
      engine === 'pdfkit' &&
      this.config.failClosedOnArabicLoss &&
      this.config.bilingualEnabled
    ) {
      this.logger.error(
        `[PDF][P0-9][LEGAL_COMPLIANCE_VIOLATION] moteur=pdfkit incapable de rendre l'arabe RTL — PV=${input.documentNumber} refusé.`,
      );
      throw new Error('LEGAL_PDF_ENGINE_CANNOT_RENDER_ARABIC');
    }

    try {
      if (engine === 'puppeteer') {
        return await this.generateWithPuppeteer(input);
      }
      return await this.generateWithPdfkit(input);
    } catch (err: any) {
      this.logger.error(
        `[PDF] Erreur moteur=${engine} PV=${input.documentNumber}: ${err?.message}`,
      );
      // P0-9 : en fail-closed, PAS de fallback texte silencieux (perte arabe).
      if (this.config.failClosedOnArabicLoss) {
        this.logger.error(
          `[PDF][P0-9][LEGAL_COMPLIANCE_VIOLATION] Fallback texte interdit (perte arabe RTL) — PV=${input.documentNumber} NON généré.`,
        );
        throw err instanceof Error ? err : new Error(String(err));
      }
      // Dev / compat explicite : fallback PDF texte (arabe RTL absent).
      this.logger.warn(
        `[PDF] Fallback texte (dev/compat) pour PV=${input.documentNumber} — arabe RTL absent.`,
      );
      return this.generateFallbackPdf(input);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // MOTEUR 1 : PUPPETEER (bilingue arabe/français)
  // ═══════════════════════════════════════════════════════════════════════

  private async generateWithPuppeteer(
    input: PdfDocumentInput,
  ): Promise<PdfGenerationResult> {
    // Import dynamique de puppeteer-core
    let puppeteer: any;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      puppeteer = require('puppeteer-core');
    } catch {
      throw new Error('puppeteer-core non disponible — fallback pdfkit');
    }

    // Générer QR code
    const qrDataUrl = await this.qrCodeService
      .generateVerificationQr(input.qrToken)
      .then((r) => r.dataUrl)
      .catch(() => '');

    // Charger et remplir le template HTML
    const html = await this.renderTemplate(input, qrDataUrl);

    // Lancer Chromium
    const browser = await puppeteer.launch({
      executablePath: this.config.chromiumPath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-first-run',
        '--no-zygote',
        '--single-process',
        '--disable-extensions',
      ],
    });

    try {
      const page = await browser.newPage();

      // Timeout pour éviter blocage réseau sur Google Fonts
      await page.setDefaultNavigationTimeout(15000);

      await page.setContent(html, {
        waitUntil: 'networkidle0',
        timeout: 15000,
      });

      const pdfBuffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '0', right: '0', bottom: '0', left: '0' },
      });

      const buffer = Buffer.from(pdfBuffer);
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

      this.logger.log(
        `[PDF] Puppeteer OK — PV=${input.documentNumber} ` +
          `sha256=${sha256.slice(0, 16)}… size=${buffer.length}B`,
      );

      return { buffer, sha256, pageCount: 3, engine: 'puppeteer' };
    } finally {
      await browser.close().catch(() => {});
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // MOTEUR 2 : PDFKIT (fallback — français seulement)
  // ═══════════════════════════════════════════════════════════════════════

  private async generateWithPdfkit(
    input: PdfDocumentInput,
  ): Promise<PdfGenerationResult> {
    let PDFDocument: any;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      PDFDocument = require('pdfkit');
    } catch {
      throw new Error('pdfkit non disponible');
    }

    const qrBuffer = await this.qrCodeService.generateVerificationQrBuffer(
      input.qrToken,
    );
    const actionLabel =
      LEGAL_DOCUMENT_ACTION_LABELS[input.actionType] || input.actionType;
    const generatedAtStr = this.formatDate(input.generatedAt);

    return new Promise<PdfGenerationResult>((resolve, reject) => {
      try {
        const doc = new PDFDocument({
          size: 'A4',
          margins: { top: 50, bottom: 60, left: 50, right: 50 },
        });
        const chunks: Buffer[] = [];
        doc.on('data', (c: Buffer) => chunks.push(c));
        doc.on('error', reject);
        doc.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const sha256 = crypto
            .createHash('sha256')
            .update(buffer)
            .digest('hex');
          resolve({ buffer, sha256, pageCount: 1, engine: 'pdfkit' });
        });

        const pageWidth = doc.page.width - 100;

        // Page header
        doc.rect(50, 30, pageWidth, 4).fill('#1a1a2e');
        doc
          .font('Helvetica-Bold')
          .fontSize(14)
          .fillColor('#1a1a2e')
          .text("PROCÈS-VERBAL NUMÉRIQUE D'HUISSIER — MAZADTN", {
            align: 'center',
          });
        doc
          .font('Helvetica')
          .fontSize(9)
          .fillColor('#c0392b')
          .text('La version arabe fait foi juridiquement.', {
            align: 'center',
          });
        doc.moveDown(0.5);

        // Number banner
        const bannerY = doc.y;
        doc.rect(50, bannerY, pageWidth, 30).fill('#f5f5f5');
        doc
          .font('Helvetica-Bold')
          .fontSize(10)
          .fillColor('#1a1a2e')
          .text(`N° ${input.documentNumber}`, 60, bannerY + 7);
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor('#666')
          .text(`${generatedAtStr}`, 60, bannerY + 18);
        doc.y = bannerY + 35;

        // Action title
        doc
          .font('Helvetica-Bold')
          .fontSize(11)
          .fillColor('#c0392b')
          .text(`OBJET : ${actionLabel.toUpperCase()}`, { align: 'center' });
        doc.moveDown(0.3);
        doc
          .moveTo(50, doc.y)
          .lineTo(50 + pageWidth, doc.y)
          .stroke('#1a1a2e');
        doc.moveDown(0.3);

        // PV 2.0 — Déclaration juridique
        const civility = input.actor.civility || '';
        const declName = [civility, input.actor.name].filter(Boolean).join(' ') || '—';
        doc
          .font('Helvetica-Oblique')
          .fontSize(9)
          .fillColor('#333')
          .text(
            `Je soussigné, ${declName}, Huissier de Justice territorialement compétent, ` +
              `certifie avoir procédé à la validation juridique de la présente vente conformément ` +
              `aux informations enregistrées dans la plateforme MAZADTN.`,
            { align: 'justify' },
          );
        doc.moveDown(0.4);

        // Data rows
        this.drawPdfkitTable(
          doc,
          "1. DÉCLARATION & IDENTITÉ DE L'HUISSIER",
          [
            ['Action', actionLabel],
            ['Civilité', input.actor.civility || '—'],
            ['Nom', input.actor.name || '—'],
            ['Rôle', this.roleFr(input.actor.role)],
            ['Email', input.actor.email || input.actor.id],
            ...(input.actor.officeName
              ? ([['Étude', input.actor.officeName]] as [string, string][])
              : []),
            ...(input.actor.lawyerCardNumber
              ? ([['N° carte', input.actor.lawyerCardNumber]] as [string, string][])
              : []),
            ...(input.actor.officeCity || input.actor.officeGovernorate
              ? ([
                  [
                    'Ressort',
                    [input.actor.officeCity, input.actor.officeGovernorate]
                      .filter(Boolean)
                      .join(', '),
                  ],
                ] as [string, string][])
              : []),
            ...(input.actor.officePhone
              ? ([['Tél. étude', input.actor.officePhone]] as [string, string][])
              : []),
            ...(input.actor.officeAddress
              ? ([['Adresse', input.actor.officeAddress]] as [string, string][])
              : []),
            ['Date/heure', generatedAtStr],
            ['IP', input.ipAddress || 'N/A'],
          ],
          pageWidth,
        );

        if (input.sale) {
          this.drawPdfkitTable(
            doc,
            '2. MISSION CONFIÉE',
            [
              ['Référence de la vente', input.sale.reference || input.sale.id],
              ['Titre', input.sale.title],
              ['Organisateur / Vendeur', input.sale.sellerName || 'N/A'],
              ['Nombre de lots', String(input.sale.lotsCount ?? 0)],
              ['Objet de la mission', actionLabel],
            ],
            pageWidth,
          );

          this.drawPdfkitTable(
            doc,
            '3. CONSTATATIONS',
            [
              ['Vente', `${input.sale.title} (${input.sale.reference || input.sale.id})`],
              ['Statut', input.sale.status],
              ['Vendeur', input.sale.sellerName || 'N/A'],
              ['Lots', String(input.sale.lotsCount ?? 0)],
              ['Validation', actionLabel],
            ],
            pageWidth,
          );
        }

        this.drawPdfkitTable(
          doc,
          '4. HORODATAGE OFFICIEL',
          [
            ['Heure de Tunis / UTC', generatedAtStr],
            ['Fuseau horaire', 'Africa/Tunis'],
          ],
          pageWidth,
        );

        this.drawPdfkitTable(
          doc,
          "5. CERTIFICAT D'AUTHENTICITÉ — PREUVES CRYPTOGRAPHIQUES",
          [
            ['N° officiel du PV', input.documentNumber],
            ['Identifiant unique (UUID)', input.documentId || input.actor.id || 'N/A'],
            ['Algorithme', input.proofs.signatureAlgorithm],
            ['ID Signature', input.proofs.signatureId || 'N/A'],
            ['Hash précédent', this.truncHash(input.proofs.previousHash)],
            ['Empreinte SHA-256', this.truncHash(input.proofs.currentHash)],
          ],
          pageWidth,
        );

        // QR
        if (qrBuffer) {
          doc.addPage();
          doc
            .font('Helvetica-Bold')
            .fontSize(10)
            .fillColor('#1a1a2e')
            .text('6. QR CODE DE VÉRIFICATION EN LIGNE', { align: 'center' });
          doc.moveDown(0.3);
          const qrX = 50 + (pageWidth - 100) / 2;
          doc.image(qrBuffer, qrX, doc.y, { width: 100 });
          doc.y += 110;
          doc
            .font('Helvetica')
            .fontSize(8)
            .fillColor('#1a5276')
            .text(`${this.config.publicVerifyBaseUrl}/${input.qrToken}`, {
              align: 'center',
            });
          doc.moveDown(0.8);

          // PV 2.0 — Base légale (configurable)
          const legalBasis = loadLegalBasis();
          this.drawPdfkitTable(
            doc,
            '7. BASE LÉGALE',
            legalBasis
              .slice(0, 4)
              .map((it, i) => [String(i + 1), it.fr] as [string, string]),
            pageWidth,
          );
        }

        // Footer
        const footerY = doc.page.height - 50;
        doc.rect(50, footerY - 5, pageWidth, 1).fill('#1a1a2e');
        doc
          .font('Helvetica-Bold')
          .fontSize(8)
          .fillColor('#c0392b')
          .text('La version arabe fait foi juridiquement.', 50, footerY, {
            align: 'center',
            width: pageWidth,
          });

        doc.end();
      } catch (err) {
        reject(err);
      }
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // TEMPLATE RENDERING
  // ═══════════════════════════════════════════════════════════════════════

  private async renderTemplate(
    input: PdfDocumentInput,
    qrDataUrl: string,
  ): Promise<string> {
    let template: string;
    try {
      template = fs.readFileSync(this.templatePath, 'utf-8');
    } catch {
      this.logger.warn(
        `[PDF] Template introuvable à ${this.templatePath} — utilisation template embarqué`,
      );
      template = this.getEmbeddedTemplate();
    }

    const generatedAtUTC = input.generatedAt
      .toISOString()
      .replace('T', ' ')
      .replace('Z', ' UTC');
    const generatedAtTN = this.formatDateTN(input.generatedAt);
    const verifyUrl = `${this.config.publicVerifyBaseUrl}/${input.qrToken}`;
    const hasSale = !!input.sale;

    let html = template
      .replace(/\{\{DOCUMENT_NUMBER\}\}/g, this.escape(input.documentNumber))
      .replace(
        /\{\{DOCUMENT_NUMBER_AR\}\}/g,
        this.escape(input.documentNumberAr),
      )
      .replace(
        /\{\{ACTION_LABEL_AR\}\}/g,
        this.escape(ACTION_LABELS_AR[input.actionType] || input.actionType),
      )
      .replace(
        /\{\{ACTION_LABEL_FR\}\}/g,
        this.escape(
          LEGAL_DOCUMENT_ACTION_LABELS[input.actionType] || input.actionType,
        ),
      )
      .replace(/\{\{GENERATED_AT_UTC\}\}/g, this.escape(generatedAtUTC))
      .replace(/\{\{GENERATED_AT_TN\}\}/g, this.escape(generatedAtTN))
      .replace(/\{\{ACTOR_ID\}\}/g, this.escape(input.actor.id))
      .replace(/\{\{ACTOR_NAME\}\}/g, this.escape(input.actor.name || '—'))
      .replace(/\{\{ACTOR_EMAIL\}\}/g, this.escape(input.actor.email || '—'))
      .replace(
        /\{\{ACTOR_ROLE_AR\}\}/g,
        this.escape(ROLE_LABELS_AR[input.actor.role] || input.actor.role),
      )
      .replace(
        /\{\{ACTOR_ROLE_FR\}\}/g,
        this.escape(this.roleFr(input.actor.role)),
      )
      // Identité professionnelle huissier (étude, n° carte, ressort)
      .replace(
        /\{\{OFFICE_NAME\}\}/g,
        this.escape(input.actor.officeName || '—'),
      )
      .replace(
        /\{\{LAWYER_CARD_NUMBER\}\}/g,
        this.escape(input.actor.lawyerCardNumber || '—'),
      )
      .replace(
        /\{\{OFFICE_RESSORT\}\}/g,
        this.escape(
          [input.actor.officeCity, input.actor.officeGovernorate]
            .filter(Boolean)
            .join(', ') || '—',
        ),
      )
      .replace(
        /\{\{OFFICE_PHONE\}\}/g,
        this.escape(input.actor.officePhone || '—'),
      )
      .replace(
        /\{\{OFFICE_ADDRESS\}\}/g,
        this.escape(input.actor.officeAddress || '—'),
      )
      .replace(/\{\{IP_ADDRESS\}\}/g, this.escape(input.ipAddress || 'N/A'))
      .replace(
        /\{\{SIGNATURE_ALGORITHM\}\}/g,
        this.escape(input.proofs.signatureAlgorithm || 'Ed25519'),
      )
      .replace(
        /\{\{SIGNATURE_ID\}\}/g,
        this.escape(input.proofs.signatureId || 'N/A'),
      )
      .replace(
        /\{\{PREVIOUS_HASH\}\}/g,
        this.escape(input.proofs.previousHash || 'genesis (premier document)'),
      )
      .replace(
        /\{\{CURRENT_HASH\}\}/g,
        this.escape(input.proofs.currentHash || 'N/A'),
      )
      .replace(/\{\{PDF_SHA256\}\}/g, 'calculé après génération')
      .replace(/\{\{QR_DATA_URL\}\}/g, qrDataUrl || '')
      .replace(/\{\{VERIFY_URL\}\}/g, this.escape(verifyUrl))
      .replace(/\{\{WATERMARK_AR\}\}/g, this.escape(this.config.pdfWatermarkAr))
      .replace(
        /\{\{WATERMARK_FR\}\}/g,
        this.escape(this.config.pdfWatermarkFr),
      )
      // PV 2.0 — civilité, UUID document
      .replace(/\{\{ACTOR_CIVILITY\}\}/g, this.escape(input.actor.civility || '—'))
      .replace(
        /\{\{DOCUMENT_UUID\}\}/g,
        this.escape(input.documentId || input.actor.id || 'N/A'),
      );

    // PV 2.0 — base légale configurable (4 entrées fr/ar)
    const legalBasis = loadLegalBasis();
    for (let i = 0; i < 4; i++) {
      const item = legalBasis[i] || { fr: '—', ar: '—' };
      html = html
        .replace(new RegExp(`\\{\\{LEGAL_BASIS_${i + 1}_FR\\}\\}`, 'g'), this.escape(item.fr))
        .replace(new RegExp(`\\{\\{LEGAL_BASIS_${i + 1}_AR\\}\\}`, 'g'), this.escape(item.ar));
    }

    // Conditional sale section
    if (hasSale && input.sale) {
      const s = input.sale;
      html = html
        .replace(/\{\{SALE_REFERENCE\}\}/g, this.escape(s.reference || s.id))
        .replace(/\{\{SALE_TITLE\}\}/g, this.escape(s.title))
        .replace(
          /\{\{SALE_STATUS_AR\}\}/g,
          this.escape(SALE_STATUS_AR[s.status] || s.status),
        )
        .replace(
          /\{\{SALE_STATUS_FR\}\}/g,
          this.escape(s.status?.toUpperCase() || 'N/A'),
        )
        .replace(/\{\{SELLER_NAME\}\}/g, this.escape(s.sellerName || 'N/A'))
        .replace(/\{\{LOTS_COUNT\}\}/g, String(s.lotsCount ?? 0))
        .replace(
          /\{\{DEPOSIT_AMOUNT\}\}/g,
          s.depositAmount ? String(s.depositAmount) : 'N/A',
        )
        .replace(
          /\{\{SALE_STARTS_AT\}\}/g,
          s.startsAt ? this.formatDateFromIso(s.startsAt) : 'N/A',
        )
        .replace(
          /\{\{SALE_ENDS_AT\}\}/g,
          s.endsAt ? this.formatDateFromIso(s.endsAt) : 'N/A',
        );
      // Keep sale sections
      html = html
        .replace(/\{\{#IF_SALE_START\}\}/g, '')
        .replace(/\{\{#IF_SALE_END\}\}/g, '');
    } else {
      // Remove conditional sale sections
      html = html.replace(
        /\{\{#IF_SALE_START\}\}[\s\S]*?\{\{#IF_SALE_END\}\}/g,
        '',
      );
    }

    // ─── F0.2 — Section financière conditionnelle (settlement officiel) ──────
    const fin = input.financial;
    if (fin) {
      const fmt = (n: number) =>
        Number(n || 0).toLocaleString('fr-TN', {
          minimumFractionDigits: 0,
          maximumFractionDigits: 3,
        });
      const cur = this.escape(fin.currency || 'TND');
      const finDate = fin.settlementDate
        ? this.formatDateFromIso(fin.settlementDate)
        : 'N/A';
      html = html
        .replace(/\{\{FIN_ADJUDICATION_PRICE\}\}/g, this.escape(fmt(fin.adjudicationPrice)))
        .replace(/\{\{FIN_PLATFORM_TTC\}\}/g, this.escape(fmt(fin.platformCommissionTtc)))
        .replace(/\{\{FIN_BAILIFF_TTC\}\}/g, this.escape(fmt(fin.bailiffCommissionTtc)))
        .replace(/\{\{FIN_SELLER_NET\}\}/g, this.escape(fmt(fin.sellerNetAmount)))
        .replace(/\{\{FIN_CURRENCY\}\}/g, cur)
        .replace(/\{\{FIN_VAT_RATE\}\}/g, this.escape(String(fin.vatRate ?? 19)))
        .replace(/\{\{FIN_SETTLEMENT_ID\}\}/g, this.escape(fin.settlementId))
        .replace(/\{\{FIN_SETTLEMENT_DATE\}\}/g, this.escape(finDate))
        .replace(/\{\{FIN_SETTLEMENT_STATUS\}\}/g, this.escape(fin.settlementStatus))
        .replace(/\{\{FIN_SETTLEMENT_VERSION\}\}/g, this.escape(fin.settlementVersion || '1.0'))
        .replace(/\{\{PV_HASH\}\}/g, this.escape(input.pvHash || 'N/A'))
        .replace(/\{\{#IF_FINANCIAL_START\}\}/g, '')
        .replace(/\{\{#IF_FINANCIAL_END\}\}/g, '');
    } else {
      // Pas de settlement (flag OFF) → on retire les sections financières.
      html = html
        .replace(/\{\{#IF_FINANCIAL_START\}\}[\s\S]*?\{\{#IF_FINANCIAL_END\}\}/g, '')
        .replace(/\{\{PV_HASH\}\}/g, 'N/A');
    }

    return html;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // FALLBACK ULTIME
  // ═══════════════════════════════════════════════════════════════════════

  private generateFallbackPdf(input: PdfDocumentInput): PdfGenerationResult {
    const actionAr = ACTION_LABELS_AR[input.actionType] || input.actionType;
    const actionFr =
      LEGAL_DOCUMENT_ACTION_LABELS[input.actionType] || input.actionType;
    const content = [
      `%% PV MAZADTN — FALLBACK PDF`,
      `%% ${input.documentNumber}`,
      `%% Action AR: ${actionAr}`,
      `%% Action FR: ${actionFr}`,
      `%% Date: ${input.generatedAt.toISOString()}`,
      `%% Actor: ${input.actor.email || input.actor.id}`,
      `%% Sale: ${input.sale?.id || 'N/A'}`,
      `%% Hash: ${input.proofs.currentHash || 'N/A'}`,
      `%% Token QR: ${input.qrToken}`,
      `%% Footer AR: النسخة العربية هي النسخة القانونية المعتمدة`,
      `%% Footer FR: La version arabe fait foi juridiquement.`,
    ].join('\n');

    const pdfContent =
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n` +
      `2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n` +
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n%%EOF\n` +
      content;

    const buffer = Buffer.from(pdfContent, 'utf-8');
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    return { buffer, sha256, pageCount: 1, engine: 'fallback' };
  }

  // ═══════════════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════════════

  private drawPdfkitTable(
    doc: any,
    title: string,
    rows: [string, string][],
    pageWidth: number,
  ): void {
    doc.moveDown(0.3);
    const titleY = doc.y;
    doc.rect(50, titleY, pageWidth, 18).fill('#eaf0fb');
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor('#1a1a2e')
      .text(title, 55, titleY + 4);
    doc.y = titleY + 22;
    for (const [label, value] of rows) {
      const rowY = doc.y;
      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#555')
        .text(label + ':', 50, rowY, { width: 140, continued: false });
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#222')
        .text(value || '—', 195, rowY, {
          width: pageWidth - 145,
          continued: false,
        });
      doc.y = Math.max(doc.y, rowY + 12);
    }
  }

  private escape(s: string): string {
    if (!s) return '';
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private roleFr(role: string): string {
    const map: Record<string, string> = {
      bailiff: 'Huissier de Justice',
      huissier: 'Huissier de Justice',
      auctioneer: 'Huissier de Justice',
      supervisor: 'Superviseur Juridique',
      admin: 'Administrateur',
      super_admin: 'Super Administrateur',
    };
    return map[role?.toLowerCase()] || role;
  }

  private formatDate(d: Date): string {
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
  }

  private formatDateTN(d: Date): string {
    // Tunisie = UTC+1 (CET)
    const tn = new Date(d.getTime() + 60 * 60 * 1000);
    return this.formatDate(tn) + ' (Tunis)';
  }

  private formatDateFromIso(iso: string): string {
    try {
      return this.formatDate(new Date(iso));
    } catch {
      return iso;
    }
  }

  private truncHash(h: string | null): string {
    if (!h) return 'N/A';
    if (h.length <= 32) return h;
    return h.slice(0, 16) + '…' + h.slice(-16);
  }

  /** Template HTML embarqué (fallback si fichier .html absent) */
  private getEmbeddedTemplate(): string {
    return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>body{font-family:Arial,sans-serif;padding:20mm;}
.rtl{direction:rtl;text-align:right;}
.ar{font-family:Tahoma,Arial,sans-serif;}
h1{color:#1a1a2e;} .footer{text-align:center;font-weight:700;color:#c0392b;margin-top:20px;border-top:2px solid #1a1a2e;padding-top:8px;}
</style></head><body>
<div class="rtl ar">
<h1 style="font-size:18pt;">محضر معاينة ومصادقة إلكتروني</h1>
<p><strong>رقم المحضر:</strong> {{DOCUMENT_NUMBER}}</p>
<p><strong>الإجراء:</strong> {{ACTION_LABEL_AR}}</p>
<p><strong>التاريخ:</strong> {{GENERATED_AT_UTC}}</p>
<p><strong>المنفذ:</strong> {{ACTOR_EMAIL}} ({{ACTOR_ROLE_AR}})</p>
<p><strong>Hash:</strong> {{CURRENT_HASH}}</p>
<div class="footer">النسخة العربية هي النسخة القانونية المعتمدة</div>
</div>
<div style="page-break-before:always;">
<h1>Procès-Verbal Numérique — {{ACTION_LABEL_FR}}</h1>
<p><strong>N° :</strong> {{DOCUMENT_NUMBER}}</p>
<p><strong>Date :</strong> {{GENERATED_AT_UTC}}</p>
<p><strong>Acteur :</strong> {{ACTOR_EMAIL}} ({{ACTOR_ROLE_FR}})</p>
<p><strong>Hash :</strong> {{CURRENT_HASH}}</p>
<img src="{{QR_DATA_URL}}" width="100" /><br/>
<a href="{{VERIFY_URL}}">{{VERIFY_URL}}</a>
<div class="footer">La version arabe fait foi juridiquement.</div>
</div>
</body></html>`;
  }
}
