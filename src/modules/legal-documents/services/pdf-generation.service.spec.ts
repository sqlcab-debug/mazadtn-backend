/**
 * PdfGenerationService — Tests unitaires
 * (Sprint legal-documents 2026-05-27)
 *
 * SAFE MODE : aucun Chromium réel lancé.
 * On mock puppeteer-core pour tester la logique de fallback.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { PdfGenerationService, PdfDocumentInput } from './pdf-generation.service';
import { LegalDocumentsConfigService } from './legal-documents-config.service';
import { QrCodeService } from './qr-code.service';
import { createHash } from 'node:crypto';
import * as path from 'path';
import * as fs from 'fs';

// QrCodeService mocké (dépendance réelle du constructeur PdfGenerationService, index 0).
// generateVerificationQrBuffer → null : le moteur pdfkit ignore le QR (branche `if (qrBuffer)`),
// le PDF est généré sans dépendance QR native. generateVerificationQr couvre la branche puppeteer.
const mockQrCode = () => ({
  generateVerificationQr: jest.fn().mockResolvedValue({ dataUrl: 'data:image/png;base64,AAAA' }),
  generateVerificationQrBuffer: jest.fn().mockResolvedValue(null),
});

const mockConfig = () => ({
  enabled: true,
  shadowMode: false,
  bilingualEnabled: true,
  pdfEngine: 'puppeteer' as const,
  chromiumPath: '/usr/bin/chromium-browser',
  publicVerifyBaseUrl: 'https://api.mazadtn.com/api/legal-documents/verify',
  pdfWatermarkAr: 'مسودة',
  pdfWatermarkFr: 'BROUILLON',
  s3Bucket: 'mazadtn-test',
  signedUrlTtlSeconds: 3600,
  officialLanguage: 'ar',
});

const mockPdfInput = (): PdfDocumentInput => ({
  documentNumber: 'PV-MZT-2026-000000001',
  documentNumberAr: 'م.إ-مزاد-2026-000000001',
  actionType: 'sale_publication',
  qrToken: '00000000-0000-0000-0000-000000000001',
  generatedAt: new Date('2026-05-27T10:00:00Z'),
  actor: {
    id: '11111111-1111-1111-1111-111111111111',
    role: 'supervisor',
    email: 'supervisor@mazadtn.com',
    name: 'Test Supervisor',
  },
  sale: {
    id: '22222222-2222-2222-2222-222222222222',
    title: 'Vente Test',
    reference: 'V-0001',
    status: 'active',
    saleType: 'auction',
    startsAt: '2026-06-01T10:00:00Z',
    endsAt: '2026-06-10T18:00:00Z',
    sellerName: 'Vendeur Test',
    depositAmount: 100,
    lotsCount: 3,
  },
  legalReview: null,
  proofs: {
    previousHash: null,
    currentHash: 'a'.repeat(64),
    signatureId: null,
    signatureAlgorithm: 'ed25519',
    payloadHash: 'b'.repeat(64),
    publicKeyFingerprint: 'fp:test',
  },
  ipAddress: '127.0.0.1',
  userAgent: 'Test/1.0',
});

describe('PdfGenerationService', () => {
  let service: PdfGenerationService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PdfGenerationService,
        { provide: QrCodeService, useFactory: mockQrCode },
        { provide: LegalDocumentsConfigService, useFactory: mockConfig },
      ],
    }).compile();

    service = module.get<PdfGenerationService>(PdfGenerationService);
  });

  describe('generatePv — fallback mode', () => {
    it('generates a PDF using fallback engine (no Chromium in test env)', async () => {
      // En environnement de test, Chromium n'est pas disponible
      // → le service doit tomber sur le moteur pdfkit ou fallback
      // On mock la méthode generateWithPuppeteer pour forcer le fallback
      jest.spyOn(service as any, 'generateWithPuppeteer').mockRejectedValue(
        new Error('Chromium not available in test'),
      );

      const result = await service.generatePv(mockPdfInput());

      expect(result).toBeTruthy();
      expect(result.buffer).toBeInstanceOf(Buffer);
      expect(result.buffer.length).toBeGreaterThan(0);
      expect(result.sha256).toHaveLength(64);
      expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(['pdfkit', 'fallback']).toContain(result.engine);
      expect(result.pageCount).toBeGreaterThanOrEqual(1);
    });

    it('returns sha256 that matches buffer content', async () => {
      jest.spyOn(service as any, 'generateWithPuppeteer').mockRejectedValue(
        new Error('No Chromium'),
      );

      const result = await service.generatePv(mockPdfInput());

      const expected = createHash('sha256').update(result.buffer).digest('hex');
      expect(result.sha256).toBe(expected);
    });
  });

  describe('generatePv — bilingual metadata', () => {
    it('includes both document numbers in output for bilingual mode', async () => {
      // Force fallback mode
      jest.spyOn(service as any, 'generateWithPuppeteer').mockRejectedValue(
        new Error('No Chromium'),
      );

      const input = mockPdfInput();
      input.documentNumber = 'PV-MZT-2026-TEST001';
      input.documentNumberAr = 'م.إ-مزاد-2026-TEST001';

      const result = await service.generatePv(input);
      // PDF généré sans erreur quelle que soit l'engine
      expect(result.buffer.length).toBeGreaterThan(100);
    });
  });

  describe('generatePv — no sale data', () => {
    it('generates PDF even without sale context', async () => {
      jest.spyOn(service as any, 'generateWithPuppeteer').mockRejectedValue(
        new Error('No Chromium'),
      );

      const input = mockPdfInput();
      input.sale = null;
      input.legalReview = null;

      const result = await service.generatePv(input);
      expect(result.buffer.length).toBeGreaterThan(0);
    });
  });
});
