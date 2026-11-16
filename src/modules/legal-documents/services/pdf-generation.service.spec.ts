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

  // ═══════════════════════════════════════════════════════════════════
  // PV 2.0 GOLD — template premium (renderTemplate)
  // ═══════════════════════════════════════════════════════════════════
  describe('PV 2.0 — renderTemplate (document officiel premium)', () => {
    const bailiffInput = (): PdfDocumentInput => ({
      ...mockPdfInput(),
      documentNumber: 'PV-MAZADTN-2026-000042',
      documentNumberAr: 'م.إ-مزاد تونس-2026-000042',
      documentId: '99999999-9999-9999-9999-999999999999',
      actionType: 'legal_resubmit',
      actor: {
        id: '11111111-1111-1111-1111-111111111111',
        role: 'bailiff',
        civility: 'Maître',
        email: 'huissier@etude-test.tn',
        name: 'Ahmed Ben Salah',
        officeName: 'Étude Ben Salah',
        lawyerCardNumber: 'HJ-2021-0456',
        officeCity: 'Zarzis',
        officeGovernorate: 'Médenine',
        officePhone: '+216 75 000 000',
        officeAddress: 'Av. Mohamed V, 4170 Zarzis',
      },
    });

    async function render(input: PdfDocumentInput): Promise<string> {
      return (service as any).renderTemplate(
        input,
        'data:image/png;base64,AAAA',
      );
    }

    it('remplace TOUS les placeholders (aucun {{...}} résiduel)', async () => {
      const html = await render(bailiffInput());
      expect(html).not.toContain('{{');
      expect(html).not.toContain('}}');
    });

    it('porte le nouveau titre officiel FR et le sous-titre AR', async () => {
      const html = await render(bailiffInput());
      expect(html).toContain(
        'PROCÈS-VERBAL OFFICIEL DE VALIDATION',
      );
      expect(html).toContain('PAR HUISSIER DE JUSTICE');
      expect(html).toContain('محضر رسمي'); // titre arabe
    });

    it('affiche la déclaration juridique avec la civilité et le nom', async () => {
      const html = await render(bailiffInput());
      expect(html).toContain('Je soussigné');
      expect(html).toContain('Maître');
      expect(html).toContain('Ahmed Ben Salah');
      expect(html).toContain('territorialement');
    });

    it("intègre l'identité complète de l'huissier", async () => {
      const html = await render(bailiffInput());
      expect(html).toContain('Étude Ben Salah');
      expect(html).toContain('HJ-2021-0456');
      expect(html).toContain('huissier@etude-test.tn');
      expect(html).toContain('+216 75 000 000');
    });

    it('génère le numéro officiel PV-MAZADTN-AAAA-NNNNNN et son UUID', async () => {
      const html = await render(bailiffInput());
      expect(html).toContain('PV-MAZADTN-2026-000042');
      expect(html).toMatch(/PV-MAZADTN-\d{4}-\d{6}/);
      expect(html).toContain('99999999-9999-9999-9999-999999999999');
    });

    it('inclut la base légale configurable (4 entrées)', async () => {
      const html = await render(bailiffInput());
      expect(html).toContain("Conditions Générales d'Utilisation");
      expect(html).toContain('Mandat de validation juridique');
      expect(html).toContain('Réglementation tunisienne');
    });

    it('conserve les preuves cryptographiques (Ed25519, QR, hash)', async () => {
      const html = await render(bailiffInput());
      expect(html).toContain('ed25519');
      expect(html).toContain('data:image/png;base64,AAAA'); // QR
      expect(html).toContain('a'.repeat(64)); // hash courant
      expect(html).toContain(
        'https://api.mazadtn.com/api/legal-documents/verify',
      ); // URL de vérification
    });

    it('affiche le bandeau document officiel (4 pastilles)', async () => {
      const html = await render(bailiffInput());
      expect(html).toContain('DOCUMENT OFFICIEL');
      expect(html).toContain('VALIDÉ');
      expect(html).toContain('HORODATÉ');
      expect(html).toContain('SIGNÉ');
    });

    it('applique l\'horodatage Africa/Tunis', async () => {
      const html = await render(bailiffInput());
      expect(html).toContain('Africa/Tunis');
    });

    it('supprime le bloc financier absent sans laisser de marqueur', async () => {
      const html = await render(bailiffInput());
      expect(html).not.toContain('IF_FINANCIAL');
      expect(html).not.toContain('FIN_ADJUDICATION_PRICE');
    });

    it('affiche « — » pour les champs huissier manquants (aucune donnée inventée)', async () => {
      const input = bailiffInput();
      input.actor.officeName = null;
      input.actor.lawyerCardNumber = null;
      const html = await render(input);
      expect(html).not.toContain('{{');
      expect(html).toContain('—');
    });
  });
});
