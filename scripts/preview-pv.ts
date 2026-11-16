/* eslint-disable */
/**
 * preview-pv.ts — génère un aperçu HTML (et PDF si Chromium dispo) du PV 2.0
 * en utilisant LE VRAI PdfGenerationService (aucune duplication de logique).
 * Usage: node -r ts-node/register -r tsconfig-paths/register scripts/preview-pv.ts
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  PdfGenerationService,
  PdfDocumentInput,
} from '../src/modules/legal-documents/services/pdf-generation.service';

const OUT = path.resolve(__dirname, '..', 'scripts', '.preview');
fs.mkdirSync(OUT, { recursive: true });

// QR réel via la lib qrcode (fallback placeholder si absente)
async function makeQr(): Promise<string> {
  try {
    const QR = require('qrcode');
    return await QR.toDataURL(
      'https://api.mazadtn.com/api/legal-documents/verify/00000000-0000-0000-0000-000000000abc',
      { width: 240, margin: 1 },
    );
  } catch {
    return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  }
}

const config: any = {
  enabled: true,
  shadowMode: false,
  bilingualEnabled: true,
  pdfEngine: 'puppeteer',
  chromiumPath: process.env.CHROMIUM_PATH || '/usr/bin/chromium-browser',
  publicVerifyBaseUrl: 'https://api.mazadtn.com/api/legal-documents/verify',
  pdfWatermarkAr: 'مزاد تونس',
  pdfWatermarkFr: 'MAZADTN',
  s3Bucket: 'mazadtn',
  signedUrlTtlSeconds: 3600,
  officialLanguage: 'ar',
};

const qrMock: any = {
  generateVerificationQr: async () => ({ dataUrl: await makeQr() }),
  generateVerificationQrBuffer: async () => null,
};

const input: PdfDocumentInput = {
  documentNumber: 'PV-MAZADTN-2026-000042',
  documentNumberAr: 'م.إ-مزاد تونس-2026-000042',
  documentId: '99999999-9999-9999-9999-999999999999',
  actionType: 'legal_resubmit',
  qrToken: '00000000-0000-0000-0000-000000000abc',
  generatedAt: new Date('2026-08-03T09:30:00Z'),
  actor: {
    id: '11111111-1111-1111-1111-111111111111',
    role: 'bailiff',
    civility: 'Maître',
    email: 'contact@etude-bensalah.tn',
    name: 'Ahmed Ben Salah',
    officeName: 'Étude Maître Ben Salah',
    lawyerCardNumber: 'HJ-2021-0456',
    officeCity: 'Zarzis',
    officeGovernorate: 'Médenine',
    officePhone: '+216 75 123 456',
    officeAddress: 'Avenue Mohamed V, 4170 Zarzis',
  },
  sale: {
    id: '22222222-2222-2222-2222-222222222222',
    title: 'Vente aux enchères — Matériel industriel',
    reference: 'V-2026-0087',
    status: 'active',
    saleType: 'auction',
    startsAt: '2026-08-10T10:00:00Z',
    endsAt: '2026-08-20T18:00:00Z',
    sellerName: 'Société TunisMétal SARL',
    depositAmount: 500,
    lotsCount: 12,
  },
  legalReview: null,
  proofs: {
    previousHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    currentHash: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
    signatureId: 'sig-7c2f-2026-000042',
    signatureAlgorithm: 'Ed25519',
    payloadHash: 'b'.repeat(64),
    publicKeyFingerprint: 'fp:mazadtn-legal-2026',
  } as any,
  ipAddress: '196.203.0.10',
  userAgent: 'MazadTN/1.0',
};

(async () => {
  const svc = new PdfGenerationService(qrMock, config);
  const qrDataUrl = await makeQr();

  // 1) HTML premium
  const html: string = await (svc as any).renderTemplate(input, qrDataUrl);
  const htmlPath = path.join(OUT, 'pv-2.0-preview.html');
  fs.writeFileSync(htmlPath, html, 'utf-8');
  const leftovers = (html.match(/\{\{[^}]*\}\}/g) || []).length;
  console.log(`[preview] HTML → ${htmlPath} (${html.length} octets, placeholders résiduels: ${leftovers})`);

  // 2) PDF (Puppeteer si dispo, sinon fallback PDFKit)
  try {
    const result = await svc.generatePv(input);
    const pdfPath = path.join(OUT, `pv-2.0-preview.${result.engine}.pdf`);
    fs.writeFileSync(pdfPath, result.buffer);
    console.log(
      `[preview] PDF → ${pdfPath} (engine=${result.engine}, pages=${result.pageCount}, sha256=${result.sha256.slice(0, 16)}…)`,
    );
  } catch (e: any) {
    console.log(`[preview] PDF non généré (${e?.message}) — HTML disponible pour aperçu.`);
  }
})();
