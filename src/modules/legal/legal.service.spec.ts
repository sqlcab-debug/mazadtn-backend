/**
 * Tests unitaires QW5 + P2 (sprint hardening 2026-05-22 / 2026-05-25).
 *
 * Couvre :
 *   QW5 — séparation des pouvoirs Flow B :
 *     - LegalService.assignBailiff refuse si le bailiffId à assigner est
 *       identique au created_by de la vente ET que le créateur a un rôle
 *       huissier (bailiff/huissier/auctioneer).
 *     - Autorise si le créateur a un autre rôle (admin/supervisor/seller).
 *     - Autorise si bailiffId ≠ created_by.
 *
 *   P2-FIX (2026-05-25) — rejectByBailiff :
 *     - Seul l'huissier assigné peut rejeter (ForbiddenException sinon)
 *     - Admin/supervisor peuvent rejeter sans être l'huissier assigné
 *     - Motif obligatoire
 *     - Sale renvoyée en preparation
 */
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken, getDataSourceToken } from '@nestjs/typeorm';
import { LegalService } from './legal.service';
import { LegalReview } from './entities/legal-review.entity';
import { LegalReviewHistory } from './entities/legal-review-history.entity';
import { LegalSignatureService } from './services/legal-signature.service';
import { VersioningService } from '../versioning/versioning.service';

describe('LegalService — Phase 2A hardening (QW5 conflit d\'intérêt)', () => {
  let service: LegalService;
  let reviewRepo: any;
  let historyRepo: any;
  let dataSource: any;
  let legalSignatureService: any;
  let versioningService: any;

  beforeEach(async () => {
    reviewRepo = {
      findOne: jest.fn(),
      save: jest.fn((r) => Promise.resolve({ ...r, id: r.id || 'review-1' })),
      create: jest.fn((data) => ({ ...data })),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    };
    historyRepo = {
      save: jest.fn((h) => Promise.resolve(h)),
      create: jest.fn((data) => ({ ...data })),
      find: jest.fn().mockResolvedValue([]),
    };
    dataSource = {
      query: jest.fn().mockResolvedValue([]),
      transaction: jest.fn(),
    };
    /**
     * P6-FIX (2026-05-25) : LegalSignatureService n'est plus @Optional().
     * Le test module doit fournir un mock sinon NestJS lève une erreur DI.
     */
    legalSignatureService = {
      signResource: jest.fn().mockResolvedValue({ id: 'sig-1' }),
      listForSale: jest.fn().mockResolvedValue([]),
      verifyById: jest.fn().mockResolvedValue({ valid: true }),
    };
    /**
     * VersioningService reste @Optional() mais on fournit un mock pour
     * éviter des undefined dans supervisorPublish.
     */
    versioningService = {
      createSaleVersion: jest.fn().mockResolvedValue({
        id: 'ver-1',
        versionNo: 1,
        currentHash: 'abc123',
        payloadHash: 'def456',
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LegalService,
        { provide: getRepositoryToken(LegalReview), useValue: reviewRepo },
        { provide: getRepositoryToken(LegalReviewHistory), useValue: historyRepo },
        { provide: getDataSourceToken(), useValue: dataSource },
        { provide: LegalSignatureService, useValue: legalSignatureService },
        { provide: VersioningService, useValue: versioningService },
      ],
    }).compile();

    service = module.get<LegalService>(LegalService);
  });

  describe('assignBailiff — QW5 refuse le conflit d\'intérêt', () => {
    test('REFUSE si bailiffId === sale.created_by ET role créateur = "bailiff"', async () => {
      const bailiffUserId = 'user-bailiff-creator';
      reviewRepo.findOne.mockResolvedValueOnce(null);
      reviewRepo.createQueryBuilder = jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      }));
      // ensureReview va save une nouvelle review
      reviewRepo.save.mockResolvedValueOnce({ id: 'rev-1', saleId: 'sale-1', status: 'pending' });
      // Puis dataSource.query est appelé pour lire la vente
      dataSource.query.mockResolvedValueOnce([
        { created_by: bailiffUserId, created_by_role: 'bailiff' },
      ]);

      await expect(
        service.assignBailiff({
          saleId: 'sale-1',
          bailiffId: bailiffUserId, // identique au créateur !
          actor: { id: 'user-sup-1', role: 'supervisor' },
        }),
      ).rejects.toThrow(/Conflit d'intérêt/);
    });

    test('NE crée AUCUNE review parasite quand QW5 rejette (fix 2026-07-17)', async () => {
      const bailiffUserId = 'user-bailiff-creator';
      // Le conflit est lu AVANT ensureReview → la vente est le 1er dataSource.query.
      dataSource.query.mockResolvedValueOnce([
        { created_by: bailiffUserId, created_by_role: 'bailiff' },
      ]);
      reviewRepo.findOne.mockResolvedValue(null);
      reviewRepo.createQueryBuilder = jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      }));

      await expect(
        service.assignBailiff({
          saleId: 'sale-1',
          bailiffId: bailiffUserId,
          actor: { id: 'user-sup-1', role: 'supervisor' },
        }),
      ).rejects.toThrow(/Conflit d'intérêt/);

      // ← le cœur du fix : aucune review n'a été persistée avant le rejet.
      expect(reviewRepo.save).not.toHaveBeenCalled();
    });

    test.each(['huissier', 'auctioneer'])(
      'REFUSE si role créateur = "%s" (alias bailiff)',
      async (role) => {
        const bailiffUserId = 'user-creator';
        reviewRepo.findOne.mockResolvedValueOnce(null);
        reviewRepo.createQueryBuilder = jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null),
        }));
        reviewRepo.save.mockResolvedValueOnce({ id: 'rev-1', saleId: 'sale-1', status: 'pending' });
        dataSource.query.mockResolvedValueOnce([
          { created_by: bailiffUserId, created_by_role: role },
        ]);

        await expect(
          service.assignBailiff({
            saleId: 'sale-1',
            bailiffId: bailiffUserId,
            actor: { id: 'user-sup-1', role: 'supervisor' },
          }),
        ).rejects.toThrow(/Conflit d'intérêt/);
      },
    );

    test('AUTORISE si bailiffId === sale.created_by MAIS role créateur = "supervisor"', async () => {
      reviewRepo.findOne.mockResolvedValueOnce(null);
      reviewRepo.createQueryBuilder = jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      }));
      reviewRepo.save
        .mockResolvedValueOnce({ id: 'rev-1', saleId: 'sale-1', status: 'pending' })
        .mockResolvedValueOnce({ id: 'rev-1', saleId: 'sale-1', status: 'assigned' });
      // créateur = superviseur (pas huissier) → cas normal Flow A
      dataSource.query
        .mockResolvedValueOnce([
          { created_by: 'user-sup-1', created_by_role: 'supervisor' },
        ])
        .mockResolvedValueOnce([]); // UPDATE sales status = legal_review

      await expect(
        service.assignBailiff({
          saleId: 'sale-1',
          bailiffId: 'user-sup-1', // = créateur mais pas huissier
          actor: { id: 'user-sup-2', role: 'supervisor' },
        }),
      ).resolves.toBeDefined();
    });

    test('AUTORISE si bailiffId ≠ sale.created_by (cas Flow B normal)', async () => {
      reviewRepo.findOne.mockResolvedValueOnce(null);
      reviewRepo.createQueryBuilder = jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      }));
      reviewRepo.save
        .mockResolvedValueOnce({ id: 'rev-1', saleId: 'sale-1', status: 'pending' })
        .mockResolvedValueOnce({ id: 'rev-1', saleId: 'sale-1', status: 'assigned' });
      dataSource.query
        .mockResolvedValueOnce([
          { created_by: 'bailiff-creator-A', created_by_role: 'bailiff' },
        ])
        .mockResolvedValueOnce([]); // UPDATE sales

      await expect(
        service.assignBailiff({
          saleId: 'sale-1',
          bailiffId: 'bailiff-reviewer-B', // ≠ créateur
          actor: { id: 'user-sup-1', role: 'supervisor' },
        }),
      ).resolves.toBeDefined();
    });

    test('AUTORISE si sale.created_by est null (vente legacy)', async () => {
      reviewRepo.findOne.mockResolvedValueOnce(null);
      reviewRepo.createQueryBuilder = jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      }));
      reviewRepo.save
        .mockResolvedValueOnce({ id: 'rev-1', saleId: 'sale-1', status: 'pending' })
        .mockResolvedValueOnce({ id: 'rev-1', saleId: 'sale-1', status: 'assigned' });
      dataSource.query
        .mockResolvedValueOnce([
          { created_by: null, created_by_role: null },
        ])
        .mockResolvedValueOnce([]);

      await expect(
        service.assignBailiff({
          saleId: 'sale-1',
          bailiffId: 'any-bailiff',
          actor: { id: 'user-sup-1', role: 'supervisor' },
        }),
      ).resolves.toBeDefined();
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // P2-FIX (2026-05-25) — rejectByBailiff : seul l'huissier assigné rejette
  // ──────────────────────────────────────────────────────────────────────────
  describe('rejectByBailiff — P2-FIX (2026-05-25)', () => {
    /**
     * Helper : retourne un objet review "in_review" avec un bailiff assigné.
     */
    const makeActiveReview = (bailiffId: string) => ({
      id: 'rev-1',
      saleId: 'sale-1',
      bailiffId,
      status: 'assigned',
      notes: null,
      rejectedAt: null,
      rejectedBy: null,
    });

    beforeEach(() => {
      // Réinitialise les mocks pour ce describe
      dataSource.query.mockResolvedValue([]);
    });

    test('REFUSE si acteur bailiff ≠ huissier assigné', async () => {
      const assignedBailiffId = 'bailiff-assigned-A';
      const otherBailiffId = 'bailiff-other-B';
      reviewRepo.createQueryBuilder = jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(makeActiveReview(assignedBailiffId)),
      }));

      await expect(
        service.rejectByBailiff({
          saleId: 'sale-1',
          actor: { id: otherBailiffId, sub: otherBailiffId, role: 'bailiff' },
          reason: 'Non-conformité COC tunisien article 12',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    test('ACCEPTE si acteur === huissier assigné + motif fourni', async () => {
      const assignedBailiffId = 'bailiff-assigned-A';
      const review = makeActiveReview(assignedBailiffId);
      reviewRepo.createQueryBuilder = jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(review),
      }));
      reviewRepo.save.mockResolvedValueOnce({
        ...review,
        status: 'rejected',
        rejectedAt: new Date(),
        rejectedBy: assignedBailiffId,
      });

      const result = await service.rejectByBailiff({
        saleId: 'sale-1',
        actor: { id: assignedBailiffId, sub: assignedBailiffId, role: 'bailiff' },
        reason: 'Non-conformité COC tunisien article 12',
      });

      expect(result.status).toBe('rejected');
    });

    test('ACCEPTE si acteur = admin (pas huissier mais autorisé)', async () => {
      const assignedBailiffId = 'bailiff-assigned-A';
      const review = makeActiveReview(assignedBailiffId);
      reviewRepo.createQueryBuilder = jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(review),
      }));
      reviewRepo.save.mockResolvedValueOnce({
        ...review,
        status: 'rejected',
        rejectedAt: new Date(),
        rejectedBy: 'admin-user-1',
      });

      const result = await service.rejectByBailiff({
        saleId: 'sale-1',
        actor: { id: 'admin-user-1', sub: 'admin-user-1', role: 'admin' },
        reason: 'Motif administratif valide',
      });

      expect(result.status).toBe('rejected');
    });

    // Aucune révision active / révision introuvable → même branche (recherche par saleId
    // excluant published/rejected → getOne null). Contrat métier = NotFoundException (comme
    // les tests frères assertent le TYPE d'exception, pas une sous-chaîne de message).
    test('REFUSE si aucune révision active / révision introuvable → NotFoundException', async () => {
      reviewRepo.createQueryBuilder = jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null), // pas de révision active
      }));

      await expect(
        service.rejectByBailiff({
          saleId: 'sale-no-review',
          actor: { id: 'bailiff-1', sub: 'bailiff-1', role: 'bailiff' },
          reason: 'Motif quelconque',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    test('REFUSE si motif vide (motif obligatoire) → BadRequestException', async () => {
      // La garde de motif intervient AVANT la lecture de la révision (fail-fast) : pas de mock getOne.
      await expect(
        service.rejectByBailiff({
          saleId: 'sale-1',
          actor: { id: 'bailiff-assigned-A', sub: 'bailiff-assigned-A', role: 'bailiff' },
          reason: '   ', // blanc → refusé
        }),
      ).rejects.toThrow(BadRequestException);
    });

    test('REFUSE si rôle non habilité (buyer) → ForbiddenException', async () => {
      // Le gate de rôle intervient en premier (ni huissier, ni admin/superviseur).
      await expect(
        service.rejectByBailiff({
          saleId: 'sale-1',
          actor: { id: 'buyer-1', sub: 'buyer-1', role: 'buyer' },
          reason: 'Motif quelconque',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    test('P4-FIX : activity_log INSERT appelé après rejet réussi', async () => {
      const assignedBailiffId = 'bailiff-assigned-A';
      const review = makeActiveReview(assignedBailiffId);
      reviewRepo.createQueryBuilder = jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(review),
      }));
      reviewRepo.save.mockResolvedValueOnce({
        ...review,
        status: 'rejected',
        rejectedAt: new Date(),
        rejectedBy: assignedBailiffId,
      });
      dataSource.query.mockResolvedValue([]);

      await service.rejectByBailiff({
        saleId: 'sale-1',
        actor: { id: assignedBailiffId, sub: assignedBailiffId, role: 'bailiff', email: 'bailiff@test.com' },
        reason: 'Non-conformité COC',
      });

      // dataSource.query appelé au moins deux fois (UPDATE sales + INSERT activity_log)
      expect(dataSource.query.mock.calls.length).toBeGreaterThanOrEqual(2);
      // Vérifier que l'action 'legal_reject_by_bailiff' a été passée en paramètre
      // writeActivityLog utilise $1 → la valeur est dans call[1][0] (params array)
      const allCalls = dataSource.query.mock.calls;
      const activityInsert = allCalls.find(
        (call: any[]) => Array.isArray(call[1]) && call[1][0] === 'legal_reject_by_bailiff',
      );
      expect(activityInsert).toBeDefined();
    });
  });

  // Garde anti-régression (bug 2026-08-04) : une vente supprimée (soft-delete admin)
  // ne doit JAMAIS apparaître dans les listes huissier (pending / validés / refusés).
  describe('exclusion des ventes soft-deleted (huissier)', () => {
    it('listPendingSales (huissier) filtre s.deleted_at IS NULL', async () => {
      dataSource.query.mockClear();
      dataSource.query.mockResolvedValueOnce([]);
      await service.listPendingSales('bailiff-1');
      const sql = String(dataSource.query.mock.calls[0][0]).replace(/\s+/g, ' ');
      expect(sql).toContain('s.deleted_at IS NULL');
    });

    it('listBailiffDecidedReviews filtre s.deleted_at IS NULL', async () => {
      dataSource.query.mockClear();
      dataSource.query.mockResolvedValueOnce([]);
      await service.listBailiffDecidedReviews('bailiff-1');
      const sql = String(dataSource.query.mock.calls[0][0]).replace(/\s+/g, ' ');
      expect(sql).toContain('s.deleted_at IS NULL');
    });
  });
});
