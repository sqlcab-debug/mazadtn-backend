/**
 * LegalDocumentService — Tests unitaires
 * (Sprint legal-documents 2026-05-27)
 *
 * SAFE MODE STRICT : ces tests ne touchent aucune DB, aucun S3, aucun Redis.
 * Tous les services dépendants sont mockés.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { Repository, DataSource } from 'typeorm';
import { LegalDocumentService } from './legal-document.service';
import { LegalDocument } from '../entities/legal-document.entity';
import { QrCodeService } from './qr-code.service';
import { PdfGenerationService } from './pdf-generation.service';
import { DocumentSignatureService } from './document-signature.service';
import { ImmutableArchiveService } from './immutable-archive.service';
import { LegalProofChainService } from './legal-proof-chain.service';
import { LegalDocumentsConfigService } from './legal-documents-config.service';

const mockRepo = () => ({
  findOne: jest.fn(),
  find: jest.fn(),
  create: jest.fn(),
  save: jest.fn(),
  createQueryBuilder: jest.fn(() => ({
    orderBy: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  })),
});

const mockDataSource = () => ({
  query: jest.fn().mockResolvedValue([]),
});

const mockQrCode = () => ({
  generateQrCodeDataUrl: jest.fn().mockResolvedValue('data:image/png;base64,mock'),
});

const mockPdf = () => ({
  generatePv: jest.fn().mockResolvedValue({
    buffer: Buffer.from('mock-pdf'),
    sha256: 'a'.repeat(64),
    pageCount: 2,
    engine: 'fallback',
  }),
});

const mockSignature = () => ({
  signPayload: jest.fn().mockReturnValue({
    payloadHash: 'b'.repeat(64),
    publicKeyFingerprint: 'fp:mock',
    signature: 'sig-mock',
    algorithm: 'ed25519',
  }),
});

const mockArchive = () => ({
  archivePdf: jest.fn().mockResolvedValue({ success: true, s3Key: 'legal-documents/2026/05/27/PV-TEST.pdf' }),
  getSignedDownloadUrl: jest.fn().mockResolvedValue('https://s3.example.com/signed'),
});

const mockProofChain = () => ({
  computeChainHashes: jest.fn().mockResolvedValue({
    previousHash: null,
    currentHash: 'c'.repeat(64),
  }),
  verifySaleChain: jest.fn().mockResolvedValue({
    valid: true,
    documentsChecked: 0,
    errors: [],
  }),
});

const mockConfig = (enabled = false, shadow = true) => ({
  enabled,
  shadowMode: shadow,
  bilingualEnabled: true,
  pdfEngine: 'puppeteer',
  chromiumPath: '/usr/bin/chromium-browser',
  publicVerifyBaseUrl: 'https://api.mazadtn.com/api/legal-documents/verify',
  pdfWatermarkAr: 'مسودة',
  pdfWatermarkFr: 'BROUILLON',
  s3Bucket: 'mazadtn-test',
  signedUrlTtlSeconds: 3600,
  officialLanguage: 'ar',
});

describe('LegalDocumentService', () => {
  let service: LegalDocumentService;
  let repo: Repository<LegalDocument>;
  let dataSource: DataSource;
  let config: LegalDocumentsConfigService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LegalDocumentService,
        { provide: getRepositoryToken(LegalDocument), useFactory: mockRepo },
        { provide: DataSource, useFactory: mockDataSource },
        { provide: QrCodeService, useFactory: mockQrCode },
        { provide: PdfGenerationService, useFactory: mockPdf },
        { provide: DocumentSignatureService, useFactory: mockSignature },
        { provide: ImmutableArchiveService, useFactory: mockArchive },
        { provide: LegalProofChainService, useFactory: mockProofChain },
        { provide: LegalDocumentsConfigService, useValue: mockConfig(false, true) },
      ],
    }).compile();

    service = module.get<LegalDocumentService>(LegalDocumentService);
    repo = module.get<Repository<LegalDocument>>(getRepositoryToken(LegalDocument));
    dataSource = module.get<DataSource>(DataSource);
    config = module.get<LegalDocumentsConfigService>(LegalDocumentsConfigService);
  });

  // ─── Feature flag tests ──────────────────────────────────────────────────

  describe('generatePv — feature flag', () => {
    it('returns null immediately when LEGAL_DOCUMENTS_ENABLED=false', async () => {
      // config.enabled = false par défaut dans ce test
      const result = await service.generatePv({
        actionType: 'sale_publication',
        generatedBy: 'abc12345-0000-0000-0000-000000000001',
        generatedByRole: 'supervisor',
      });
      expect(result).toBeNull();
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  // ─── verifyByToken tests ─────────────────────────────────────────────────

  describe('verifyByToken', () => {
    it('returns invalid response when token not found', async () => {
      jest.spyOn(repo, 'findOne').mockResolvedValue(null);
      const result = await service.verifyByToken('non-existent-token');
      expect(result.valid).toBe(false);
      expect(result.statusAr).toBeTruthy();
      expect(result.statusFr).toBeTruthy();
    });

    it('returns revoked response for revoked document', async () => {
      const revokedDoc = {
        id: 'doc-uuid',
        documentNumber: 'PV-MZT-2026-000000001',
        documentNumberAr: 'م.إ-مزاد-2026-000000001',
        qrVerificationToken: 'some-token',
        revokedAt: new Date('2026-05-27'),
        actionType: 'sale_publication',
        saleId: null,
        generatedBy: 'user-uuid',
        generatedByRole: 'supervisor',
        generatedByEmail: null,
        pdfS3Key: null,
        pdfSha256: null,
        previousHash: null,
        currentHash: null,
        signatureId: null,
        immutableSnapshot: null,
        ipAddress: null,
        userAgent: null,
        mfaSessionId: null,
        createdAt: new Date(),
        archivedAt: null,
        legalReviewId: null,
      } as LegalDocument;
      jest.spyOn(repo, 'findOne').mockResolvedValue(revokedDoc);

      const result = await service.verifyByToken('some-token');
      expect(result.valid).toBe(false);
      expect(result.statusFr).toContain('révoqué');
    });

    it('returns valid response for valid document', async () => {
      const validDoc = {
        id: 'doc-uuid',
        documentNumber: 'PV-MZT-2026-000000001',
        documentNumberAr: 'م.إ-مزاد-2026-000000001',
        qrVerificationToken: 'valid-token',
        revokedAt: null,
        actionType: 'sale_publication',
        saleId: null,
        generatedBy: 'user-uuid',
        generatedByRole: 'supervisor',
        generatedByEmail: null,
        pdfS3Key: 'legal-documents/pv.pdf',
        pdfSha256: 'abc'.repeat(21) + 'a',
        previousHash: null,
        currentHash: 'd'.repeat(64),
        signatureId: null,
        immutableSnapshot: {},
        ipAddress: null,
        userAgent: null,
        mfaSessionId: null,
        createdAt: new Date(),
        archivedAt: null,
        legalReviewId: null,
      } as LegalDocument;
      jest.spyOn(repo, 'findOne').mockResolvedValue(validDoc);
      jest.spyOn(dataSource, 'query').mockResolvedValue([]);

      const result = await service.verifyByToken('valid-token');
      expect(result.valid).toBe(true);
      expect(result.statusAr).toContain('صحيحة');
      expect(result.statusFr).toContain('valide');
    });
  });

  // ─── findById tests ──────────────────────────────────────────────────────

  describe('findById', () => {
    it('throws NotFoundException for unknown ID', async () => {
      jest.spyOn(repo, 'findOne').mockResolvedValue(null);
      await expect(service.findById('unknown-id')).rejects.toThrow(NotFoundException);
    });

    it('returns document when found', async () => {
      const doc = { id: 'test-id', documentNumber: 'PV-MZT-2026-000000001' } as LegalDocument;
      jest.spyOn(repo, 'findOne').mockResolvedValue(doc);
      const result = await service.findById('test-id');
      expect(result.id).toBe('test-id');
    });
  });

  // ─── findAll tests ───────────────────────────────────────────────────────

  describe('findAll', () => {
    it('returns paginated response with total', async () => {
      const result = await service.findAll({ limit: 10, offset: 0 });
      expect(result).toHaveProperty('data');
      expect(result).toHaveProperty('total');
      expect(result).toHaveProperty('limit');
      expect(result).toHaveProperty('offset');
    });
  });

  // ─── PV 2.0 — numéro officiel ─────────────────────────────────────────────

  describe('generateOfficialDocumentNumber (PV 2.0)', () => {
    it('génère le format PV-MAZADTN-AAAA-NNNNNN (6 chiffres) via la séquence', async () => {
      jest.spyOn(dataSource, 'query').mockResolvedValue([{ seq: 42 }]);
      const res = await (service as any).generateOfficialDocumentNumber(
        new Date('2026-08-03T10:00:00Z'),
      );
      expect(res.documentNumber).toBe('PV-MAZADTN-2026-000042');
      expect(res.documentNumber).toMatch(/^PV-MAZADTN-\d{4}-\d{6}$/);
      expect(res.documentNumberAr).toContain('مزاد تونس');
      expect(res.documentNumberAr).toContain('000042');
      expect(res.sequenceNum).toBe(42);
    });

    it('ne tronque jamais un numéro de séquence à plus de 6 chiffres', async () => {
      jest.spyOn(dataSource, 'query').mockResolvedValue([{ seq: 1234567 }]);
      const res = await (service as any).generateOfficialDocumentNumber(
        new Date('2026-08-03T10:00:00Z'),
      );
      expect(res.documentNumber).toBe('PV-MAZADTN-2026-1234567');
    });

    it('bascule sur un fallback horodaté si la séquence est absente', async () => {
      jest.spyOn(dataSource, 'query').mockRejectedValue(new Error('no seq'));
      const res = await (service as any).generateOfficialDocumentNumber(
        new Date('2026-08-03T10:00:00Z'),
      );
      expect(res.documentNumber).toMatch(/^PV-20260803-[0-9A-F]{8}$/);
      expect(res.sequenceNum).toBeNull();
    });
  });

  // ─── getDocumentHistory tests ─────────────────────────────────────────────

  describe('getDocumentHistory', () => {
    it('returns document with empty chain when no saleId', async () => {
      const doc = {
        id: 'doc-uuid', saleId: null,
        documentNumber: 'PV-MZT-2026-000000001',
        createdAt: new Date(), revokedAt: null,
        actionType: 'sale_publication',
      } as LegalDocument;
      jest.spyOn(repo, 'findOne').mockResolvedValue(doc);
      jest.spyOn(repo, 'find').mockResolvedValue([doc]);

      const result = await service.getDocumentHistory('doc-uuid');
      expect(result.document.id).toBe('doc-uuid');
      expect(result.chainVerification.valid).toBe(true);
      expect(result.auditSummary.totalDocumentsForSale).toBe(1);
    });
  });
});
