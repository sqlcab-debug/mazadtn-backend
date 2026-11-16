/**
 * LegalDocumentsController — Tests unitaires
 * (Sprint legal-documents 2026-05-27)
 *
 * Vérifie le routage, les gardes et les réponses du contrôleur.
 * SAFE MODE : LegalDocumentService entièrement mocké.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { LegalDocumentsController } from './legal-documents.controller';
import { LegalDocumentService } from './services/legal-document.service';
import { LegalDocument } from './entities/legal-document.entity';

const mockService = () => ({
  findAll: jest.fn().mockResolvedValue({
    data: [], total: 0, limit: 20, offset: 0,
  }),
  findById: jest.fn(),
  verifyByToken: jest.fn(),
  findBySaleId: jest.fn().mockResolvedValue([]),
  verifyChain: jest.fn().mockResolvedValue({
    valid: true, documentsChecked: 0, errors: [],
  }),
  getDownloadUrl: jest.fn().mockResolvedValue({ url: null, expiresIn: 0 }),
  getDocumentHistory: jest.fn(),
});

describe('LegalDocumentsController', () => {
  let controller: LegalDocumentsController;
  let service: LegalDocumentService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [LegalDocumentsController],
      providers: [
        { provide: LegalDocumentService, useFactory: mockService },
      ],
    })
      // Bypass guards in unit tests
      .overrideGuard(require('../auth/guards/jwt-auth.guard').JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(require('../security/guards/roles.guard').RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<LegalDocumentsController>(LegalDocumentsController);
    service = module.get<LegalDocumentService>(LegalDocumentService);
  });

  describe('findAll', () => {
    it('delegates to service.findAll', async () => {
      // Le contrôleur lit req.user pour le self-filter RBAC (huissier → ses propres PV).
      // Un rôle admin ne mute pas la query → l'assertion de délégation reste stricte.
      const req = { user: { role: 'admin', sub: 'admin-1', id: 'admin-1' } };
      const result = await controller.findAll({ limit: 10, offset: 0 }, req);
      expect(service.findAll).toHaveBeenCalledWith({ limit: 10, offset: 0 });
      expect(result).toHaveProperty('data');
      expect(result).toHaveProperty('total');
    });

    it('restricts a bailiff to their own generated PVs (self-filter)', async () => {
      const req = { user: { role: 'bailiff', sub: 'bailiff-9', id: 'bailiff-9' } };
      await controller.findAll({ limit: 10, offset: 0 }, req);
      expect(service.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ generatedBy: 'bailiff-9' }),
      );
    });
  });

  describe('verifyByToken — @Public() endpoint (page HTML)', () => {
    // Mock Express Response
    const mockRes = () => {
      const headers: Record<string, string> = {};
      return {
        headers,
        body: '' as string,
        setHeader: jest.fn(function (this: any, k: string, v: string) {
          headers[k] = v;
        }),
        send: jest.fn(function (this: any, html: string) {
          this.body = html;
          return this;
        }),
      };
    };

    it('renders a valid bilingual HTML verification page for a known token', async () => {
      const mockVerifyResponse = {
        valid: true,
        statusAr: 'الوثيقة صحيحة وغير معدلة',
        statusFr: 'Document valide et non altéré.',
        verifiedAt: new Date().toISOString(),
        message: 'Procès-verbal authentifié.',
        document: {
          id: '44444444-4444-4444-4444-444444444444',
          documentNumber: 'PV-MAZADTN-2026-000042',
          actionType: 'legal_resubmit',
          generatedByRole: 'bailiff',
          currentHash: 'a'.repeat(64),
          qrVerificationToken: 'test-token',
          createdAt: new Date('2026-08-03T09:30:00Z'),
        },
      };
      jest.spyOn(service, 'verifyByToken').mockResolvedValue(mockVerifyResponse as any);

      const res = mockRes();
      await controller.verifyByToken('test-token', res);

      expect(service.verifyByToken).toHaveBeenCalledWith('test-token');
      // En-têtes officiels
      expect(res.setHeader).toHaveBeenCalledWith(
        'Content-Type',
        'text/html; charset=utf-8',
      );
      expect(res.headers['Content-Security-Policy']).toContain("script-src 'none'");
      // Contenu HTML bilingue
      expect(res.body).toContain('<!DOCTYPE html>');
      expect(res.body).toContain('VÉRIFICATION OFFICIELLE');
      expect(res.body).toContain('PV-MAZADTN-2026-000042');
      expect(res.body).toContain('Document authentique et valide');
      expect(res.body).toContain('Huissier de Justice'); // rôle FR
      expect(res.body).toContain('a'.repeat(64)); // hash intégrité
      expect(res.body).not.toContain('{{'); // aucun placeholder résiduel
    });

    it('renders an invalid page for an unknown token', async () => {
      const mockInvalidResponse = {
        valid: false,
        statusAr: 'الوثيقة غير موجودة',
        statusFr: 'Document introuvable.',
        verifiedAt: new Date().toISOString(),
        message: 'Token invalide.',
      };
      jest.spyOn(service, 'verifyByToken').mockResolvedValue(mockInvalidResponse as any);

      const res = mockRes();
      await controller.verifyByToken('unknown-token', res);
      expect(res.body).toContain('Document invalide ou révoqué');
      expect(res.body).toContain('Token invalide.');
    });
  });

  describe('findBySaleId', () => {
    it('calls service.findBySaleId with correct UUID', async () => {
      const saleId = '22222222-2222-2222-2222-222222222222';
      jest.spyOn(service, 'findBySaleId').mockResolvedValue([]);
      const result = await controller.findBySaleId(saleId);
      expect(service.findBySaleId).toHaveBeenCalledWith(saleId);
      expect(result).toEqual([]);
    });
  });

  describe('verifyChain', () => {
    it('returns chain verification result', async () => {
      const saleId = '33333333-3333-3333-3333-333333333333';
      const result = await controller.verifyChain(saleId);
      expect(service.verifyChain).toHaveBeenCalledWith(saleId);
      expect(result).toHaveProperty('valid');
      expect(result).toHaveProperty('documentsChecked');
    });
  });

  describe('findById', () => {
    it('delegates to service.findById', async () => {
      const docId = '44444444-4444-4444-4444-444444444444';
      const mockDoc = { id: docId, documentNumber: 'PV-MZT-2026-000000001' } as LegalDocument;
      jest.spyOn(service, 'findById').mockResolvedValue(mockDoc);

      const result = await controller.findById(docId);
      expect(service.findById).toHaveBeenCalledWith(docId);
      expect(result.id).toBe(docId);
    });

    it('propagates NotFoundException from service', async () => {
      jest.spyOn(service, 'findById').mockRejectedValue(
        new NotFoundException('Procès-verbal not found'),
      );
      await expect(controller.findById('unknown')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getHistory', () => {
    it('calls service.getDocumentHistory with id', async () => {
      const docId = '55555555-5555-5555-5555-555555555555';
      const mockHistory = {
        document: { id: docId } as LegalDocument,
        saleChain: [],
        chainVerification: { valid: true, documentsChecked: 0, errors: [] },
        auditSummary: {
          totalDocumentsForSale: 0,
          firstDocumentAt: null,
          lastDocumentAt: null,
          actionTypes: [],
        },
      };
      jest.spyOn(service, 'getDocumentHistory').mockResolvedValue(mockHistory);

      const result = await controller.getHistory(docId);
      expect(service.getDocumentHistory).toHaveBeenCalledWith(docId);
      expect(result.document.id).toBe(docId);
    });
  });

  describe('getDownloadUrl', () => {
    it('returns null url when no PDF stored', async () => {
      const result = await controller.getDownloadUrl('55555555-5555-5555-5555-555555555555');
      expect(result).toHaveProperty('url');
      expect(result.url).toBeNull();
    });
  });
});
