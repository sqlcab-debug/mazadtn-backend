/**
 * Tests unitaires PHASE 2A (sprint hardening 2026-05-22).
 *
 * Couvre les quick wins QW1 (backend-side), QW2, QW4 :
 *   - LOCKED_STATUSES refuse modification sur statuts post-publication
 *   - FORBIDDEN_PATCH_FIELDS refuse mass assignment de champs critiques
 *   - supervisorPublish refuse si legal_review existe et n'est pas 'published'
 *   - create peuple created_by_role
 *
 * Tests purement unitaires : Repository<Sale> et DataSource sont mockés.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { getRepositoryToken, getDataSourceToken } from '@nestjs/typeorm';
import { SalesService } from './sales.service';
import { Sale } from './entities/sale.entity';
import { Lot } from '../lots/entities/lot.entity';

/* ─── Mocks helpers ─── */

function makeSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    title: 'Test sale',
    slug: 'test-sale',
    description: 'desc',
    status: 'pending',
    saleType: 'standard',
    sellerName: 'SQLFM',
    sellerType: null,
    startsAt: null,
    endsAt: null,
    depositAmount: null,
    isFeatured: false,
    createdBy: 'user-1',
    createdByRole: null,
    assignedBailiffId: null,
    bailiffOfficeId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as any;
}

describe('SalesService — Phase 2A hardening', () => {
  let service: SalesService;
  let salesRepo: any;
  let dataSource: any;

  beforeEach(async () => {
    salesRepo = {
      findOne: jest.fn(),
      save: jest.fn((s) => Promise.resolve(s)),
      find: jest.fn(),
      remove: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    dataSource = {
      query: jest.fn().mockResolvedValue([]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SalesService,
        { provide: getRepositoryToken(Sale), useValue: salesRepo },
        { provide: getRepositoryToken(Lot), useValue: { find: jest.fn(), save: jest.fn(), findOne: jest.fn(), createQueryBuilder: jest.fn() } },
        { provide: getDataSourceToken(), useValue: dataSource },
      ],
    }).compile();

    service = module.get<SalesService>(SalesService);
  });

  /* ───────────── QW2 — LOCKED_STATUSES ───────────── */

  describe('QW2 — LOCKED_STATUSES bloque la modification', () => {
    const lockedStatuses = [
      'active',
      'upcoming',
      'published',
      'sold',
      'unsold',
      'closed',
      'cancelled',
      'finished',
      'ended',
    ];

    test.each(lockedStatuses)(
      'refuse PATCH sur sale en statut "%s"',
      async (status) => {
        salesRepo.findOne.mockResolvedValueOnce(makeSale({ status }));
        await expect(
          service.update('11111111-1111-1111-1111-111111111111', {
            title: 'tentative modif',
          }),
        ).rejects.toThrow(BadRequestException);
      },
    );

    test('autorise PATCH sur sale en statut "preparation"', async () => {
      // mockResolvedValue (pas Once) car update() rappelle findOne(id) à la fin
      // via `return this.findOne(id)`.
      salesRepo.findOne.mockResolvedValue(makeSale({ status: 'preparation' }));
      await expect(
        service.update('11111111-1111-1111-1111-111111111111', {
          title: 'nouveau titre',
        }),
      ).resolves.toBeDefined();
    });
  });

  /* ───────────── Gel du contenu en révision juridique (règle métier 2026-07-17) ───────────── */

  describe('legal_review — contenu gelé, dates seulement', () => {
    test('REFUSE la modification du contenu (title) quand la vente est en legal_review', async () => {
      salesRepo.findOne.mockResolvedValue(makeSale({ status: 'legal_review' }));
      await expect(
        service.update('11111111-1111-1111-1111-111111111111', {
          title: 'tentative modif pendant la revue',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    test('nomme le champ refusé dans le message', async () => {
      salesRepo.findOne.mockResolvedValue(makeSale({ status: 'legal_review' }));
      await expect(
        service.update('11111111-1111-1111-1111-111111111111', {
          depositAmount: 500,
        }),
      ).rejects.toThrow(/depositAmount/);
    });

    test('AUTORISE la modification des dates seules (le superviseur arbitre)', async () => {
      salesRepo.findOne.mockResolvedValue(makeSale({ status: 'legal_review' }));
      await expect(
        service.update('11111111-1111-1111-1111-111111111111', {
          startsAt: '2026-08-01T10:00:00Z',
          endsAt: '2026-08-10T18:00:00Z',
        }),
      ).resolves.toBeDefined();
    });

    test('REFUSE un mélange dates + contenu (le contenu ne passe pas en douce)', async () => {
      salesRepo.findOne.mockResolvedValue(makeSale({ status: 'legal_review' }));
      await expect(
        service.update('11111111-1111-1111-1111-111111111111', {
          startsAt: '2026-08-01T10:00:00Z',
          title: 'modif cachée',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    test('après publication, MÊME les dates sont refusées (verrou total)', async () => {
      salesRepo.findOne.mockResolvedValue(makeSale({ status: 'active' }));
      await expect(
        service.update('11111111-1111-1111-1111-111111111111', {
          startsAt: '2026-08-01T10:00:00Z',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  /* ───────────── FLOW_B — vente créée PAR un huissier (création = validation) ───────────── */

  describe('FLOW_B — soumission huissier', () => {
    const BAILIFF = 'bailiff-creator-1';
    const OLD_FLAG = process.env.BAILIFF_SUPERVISOR_LINK_ENABLED;

    beforeEach(() => {
      process.env.BAILIFF_SUPERVISOR_LINK_ENABLED = 'true';
      salesRepo.findOne.mockResolvedValue(
        makeSale({ status: 'preparation', createdBy: BAILIFF, createdByRole: 'bailiff' }),
      );
      // 1 lot présent ; aucune legal_review existante ; INSERT renvoie un id
      dataSource.query.mockImplementation((sql: string) => {
        if (/COUNT\(\*\)::int AS cnt\s+FROM mazadtn\.lots/.test(sql)) return Promise.resolve([{ cnt: 1 }]);
        if (/SELECT id FROM mazadtn\.legal_reviews/.test(sql)) return Promise.resolve([]);
        if (/INSERT INTO mazadtn\.legal_reviews/.test(sql)) return Promise.resolve([{ id: 'rev-flowb' }]);
        return Promise.resolve([]);
      });
    });
    afterEach(() => { process.env.BAILIFF_SUPERVISOR_LINK_ENABLED = OLD_FLAG; });

    const actor = { id: BAILIFF, sub: BAILIFF, role: 'bailiff' };

    test('crée une legal_review "published" (sinon la publication serait impossible)', async () => {
      await service.setUpcoming('11111111-1111-1111-1111-111111111111', actor);
      const insert = dataSource.query.mock.calls.find((c: any[]) =>
        /INSERT INTO mazadtn\.legal_reviews/.test(String(c[0])),
      );
      expect(insert).toBeDefined();
      expect(String(insert[0])).toMatch(/'published'/);
    });

    test("bailiff_id reste NULL — sinon QW5 signalerait un conflit d'intérêt à tort", async () => {
      await service.setUpcoming('11111111-1111-1111-1111-111111111111', actor);
      const insert = dataSource.query.mock.calls.find((c: any[]) =>
        /INSERT INTO mazadtn\.legal_reviews/.test(String(c[0])),
      );
      // La colonne bailiff_id est écrite littéralement à NULL dans le VALUES.
      expect(String(insert[0])).toMatch(/VALUES\s*\(\$1,\s*'published',\s*NULL/);
    });

    test('idempotent : une review existante ne provoque AUCUN nouvel INSERT (re-soumission)', async () => {
      dataSource.query.mockImplementation((sql: string) => {
        if (/COUNT\(\*\)::int AS cnt\s+FROM mazadtn\.lots/.test(sql)) return Promise.resolve([{ cnt: 1 }]);
        if (/SELECT id FROM mazadtn\.legal_reviews/.test(sql)) return Promise.resolve([{ id: 'deja-la' }]);
        return Promise.resolve([]);
      });
      await service.setUpcoming('11111111-1111-1111-1111-111111111111', actor);
      const insert = dataSource.query.mock.calls.find((c: any[]) =>
        /INSERT INTO mazadtn\.legal_reviews/.test(String(c[0])),
      );
      expect(insert).toBeUndefined();
    });

    test('la vente passe en "pending" (soumise au superviseur), pas en "upcoming"', async () => {
      await service.setUpcoming('11111111-1111-1111-1111-111111111111', actor);
      const saved = salesRepo.save.mock.calls.at(-1)?.[0];
      expect(saved.status).toBe('pending');
    });

    test('REFUSE une vente sans lot (garde métier conservée)', async () => {
      dataSource.query.mockImplementation((sql: string) => {
        if (/COUNT\(\*\)::int AS cnt\s+FROM mazadtn\.lots/.test(sql)) return Promise.resolve([{ cnt: 0 }]);
        return Promise.resolve([]);
      });
      await expect(
        service.setUpcoming('11111111-1111-1111-1111-111111111111', actor),
      ).rejects.toThrow(BadRequestException);
    });

    test("REFUSE si l'huissier n'est pas le créateur (QW1)", async () => {
      salesRepo.findOne.mockResolvedValue(
        makeSale({ status: 'preparation', createdBy: 'un-autre', createdByRole: 'bailiff' }),
      );
      await expect(
        service.setUpcoming('11111111-1111-1111-1111-111111111111', actor),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  /* ───── FLOW_B — rattachement superviseur : l'assignation ADMIN fait autorité ───── */

  describe('FLOW_B — auto-link superviseur', () => {
    const BAILIFF = 'bailiff-creator-1';
    const OLD_FLAG = process.env.BAILIFF_SUPERVISOR_LINK_ENABLED;
    const actor = { id: BAILIFF, sub: BAILIFF, role: 'bailiff' };

    beforeEach(() => {
      process.env.BAILIFF_SUPERVISOR_LINK_ENABLED = 'true';
      salesRepo.findOne.mockResolvedValue(
        makeSale({ status: 'preparation', createdBy: BAILIFF, createdByRole: 'bailiff' }),
      );
    });
    afterEach(() => { process.env.BAILIFF_SUPERVISOR_LINK_ENABLED = OLD_FLAG; });

    /** Router les requêtes SQL ; `linked` = le vendeur a-t-il déjà un superviseur. */
    const mockSql = (linked: boolean) =>
      dataSource.query.mockImplementation((sql: string) => {
        if (/COUNT\(\*\)::int AS cnt\s+FROM mazadtn\.lots/.test(sql)) return Promise.resolve([{ cnt: 1 }]);
        if (/SELECT id FROM mazadtn\.sellers WHERE user_id/.test(sql)) return Promise.resolve([{ id: 'seller-h1' }]);
        if (/SELECT 1 FROM mazadtn\.supervisor_sellers WHERE seller_id/.test(sql))
          return Promise.resolve(linked ? [{ '?column?': 1 }] : []);
        if (/SELECT id FROM mazadtn\.users WHERE LOWER\(role\) = 'supervisor'/.test(sql))
          return Promise.resolve([{ id: 'sup-premier' }]);
        if (/SELECT id FROM mazadtn\.legal_reviews/.test(sql)) return Promise.resolve([]);
        if (/INSERT INTO mazadtn\.legal_reviews/.test(sql)) return Promise.resolve([{ id: 'rev' }]);
        return Promise.resolve([]);
      });

    const linkInsert = () =>
      dataSource.query.mock.calls.find((c: any[]) =>
        /INSERT INTO mazadtn\.supervisor_sellers/.test(String(c[0])),
      );

    test("l'assignation ADMIN est respectée : AUCUN rattachement ajouté par-dessus", async () => {
      mockSql(true); // l'admin a déjà rattaché cet huissier à un superviseur
      await service.setUpcoming('11111111-1111-1111-1111-111111111111', actor);
      expect(linkInsert()).toBeUndefined(); // ← le bug historique insérait le 1er superviseur ici
    });

    test('filet de sécurité : sans aucune assignation, rattache au 1er superviseur (pas de vente orpheline)', async () => {
      mockSql(false);
      await service.setUpcoming('11111111-1111-1111-1111-111111111111', actor);
      const ins = linkInsert();
      expect(ins).toBeDefined();
      expect(ins[1]).toEqual(['sup-premier', 'seller-h1']);
    });

    test("le contrôle porte sur N'IMPORTE QUEL superviseur (seller_id seul), pas sur une paire", async () => {
      mockSql(true);
      await service.setUpcoming('11111111-1111-1111-1111-111111111111', actor);
      const check = dataSource.query.mock.calls.find((c: any[]) =>
        /SELECT 1 FROM mazadtn\.supervisor_sellers/.test(String(c[0])),
      );
      expect(String(check[0])).toMatch(/WHERE seller_id = \$1/);
      expect(String(check[0])).not.toMatch(/supervisor_user_id = \$1 AND seller_id/);
    });
  });

  /* ───────────── QW2 — FORBIDDEN_PATCH_FIELDS ───────────── */

  describe('QW2 — FORBIDDEN_PATCH_FIELDS bloque le mass assignment', () => {
    const forbiddenFields = [
      'createdBy',
      'created_by',
      'createdByRole',
      'created_by_role',
      'assignedBailiffId',
      'assigned_bailiff_id',
      'bailiffOfficeId',
      'bailiff_office_id',
      'integrityHash',
      'integrity_hash',
      'id',
    ];

    test.each(forbiddenFields)(
      'refuse PATCH contenant le champ "%s"',
      async (field) => {
        salesRepo.findOne.mockResolvedValueOnce(makeSale({ status: 'preparation' }));
        const payload: any = { title: 'ok', [field]: 'forged-value' };
        await expect(
          service.update('11111111-1111-1111-1111-111111111111', payload),
        ).rejects.toThrow(/ne peut pas être modifié/);
      },
    );
  });

  /* ───────────── QW1 backend-side — supervisorPublish refuse si legal_review pending ───────────── */

  describe('QW1 backend — supervisorPublish refuse si legal_review existe et != published', () => {
    test.each(['pending', 'assigned', 'in_review', 'resubmitted', 'rejected'])(
      'refuse si legal_review.status = "%s"',
      async (legalStatus) => {
        salesRepo.findOne.mockResolvedValueOnce(makeSale({ status: 'pending' }));
        // dataSource.query est appelé pour : legal_reviews check, puis lot count
        dataSource.query
          .mockResolvedValueOnce([{ status: legalStatus }]) // legal_reviews
          .mockResolvedValueOnce([{ cnt: 1 }]); // lots count
        await expect(
          service.supervisorPublish('11111111-1111-1111-1111-111111111111', {}),
        ).rejects.toThrow(/révision juridique/);
      },
    );

    test('autorise si legal_review.status = "published"', async () => {
      // mockResolvedValue (pas Once) car supervisorPublish finit par
      // `return this.findOne(id)` qui appelle findOne une 2e fois.
      salesRepo.findOne.mockResolvedValue(makeSale({ status: 'pending' }));
      dataSource.query
        .mockResolvedValueOnce([{ status: 'published' }]) // legal_reviews → OK
        .mockResolvedValueOnce([{ cnt: 1 }]) // lots count
        .mockResolvedValue([]); // cascades suivantes
      await expect(
        service.supervisorPublish('11111111-1111-1111-1111-111111111111', {}),
      ).resolves.toBeDefined();
    });

    test('REJETTE si AUCUNE legal_review (bypass NULL fermé — fix sécurité 2026-05-23)', async () => {
      // FIX CRITIQUE 2026-05-23 (Process Check audit #2) : l'absence de
      // legal_review ne PASSE PLUS la publication (avant : bypass legacy Flow A).
      // supervisorPublish exige désormais une legal_review status='published'.
      salesRepo.findOne.mockResolvedValue(makeSale({ status: 'pending' }));
      dataSource.query
        .mockResolvedValueOnce([]) // pas de legal_reviews → refus
        .mockResolvedValueOnce([{ cnt: 1 }]) // lots count (jamais atteint)
        .mockResolvedValue([]); // cascades suivantes (jamais atteintes)
      await expect(
        service.supervisorPublish('11111111-1111-1111-1111-111111111111', {}),
      ).rejects.toThrow(/validation juridique/);
    });
  });

  /* ───────────── PHASE 3D — Snapshot publication immutable ───────────── */

  describe('PHASE 3D — buildSaleSnapshot + safeCreateSaleVersion', () => {
    let versioningSpy: any;

    beforeEach(async () => {
      versioningSpy = {
        createSaleVersion: jest.fn().mockResolvedValue({ id: 'v-1' }),
      };
      // Re-créer le service avec VersioningService mocké
      const mod = await Test.createTestingModule({
        providers: [
          SalesService,
          { provide: getRepositoryToken(Sale), useValue: salesRepo },
          { provide: getDataSourceToken(), useValue: dataSource },
          { provide: 'VersioningService', useValue: versioningSpy },
        ],
      })
        .overrideProvider(SalesService)
        .useFactory({
          factory: () =>
            new SalesService(salesRepo, {} as any, dataSource, versioningSpy as any),
        })
        .compile();
      service = mod.get<SalesService>(SalesService);
    });

    test('create() appelle versioningService.createSaleVersion avec eventType "created"', async () => {
      salesRepo.save = jest.fn((s) => Promise.resolve({ ...s, id: 'new-sale-id' }));
      dataSource.query.mockResolvedValue([]);

      await service.create(
        { title: 'Vente test' },
        { sub: 'user-1', role: 'admin' },
      );

      expect(versioningSpy.createSaleVersion).toHaveBeenCalled();
      const call = versioningSpy.createSaleVersion.mock.calls[0][0];
      expect(call.eventType).toBe('created');
      expect(call.payload.title).toBe('Vente test');
      expect(call.actor.role).toBe('admin');
    });

    test('supervisorPublish() crée un snapshot avec eventType "published"', async () => {
      salesRepo.findOne.mockResolvedValue(
        makeSale({ status: 'pending', saleType: 'standard' }),
      );
      dataSource.query.mockImplementation((sql: string) => {
        if (/legal_review/i.test(sql)) return Promise.resolve([{ status: 'published' }]); // gate OK
        if (/starting_price/i.test(sql)) return Promise.resolve([]); // tous les lots ont un prix de départ (> 0)
        if (/COUNT\(\*\)::int AS cnt FROM mazadtn\.lots/i.test(sql)) return Promise.resolve([{ cnt: 2 }]); // lots count / snapshot lotsCount
        return Promise.resolve([]); // cascades suivantes
      });

      await service.supervisorPublish('11111111-1111-1111-1111-111111111111', {});

      // Le 1er appel doit être eventType 'published' (snapshot publication)
      // mais createSaleVersion peut être appelé plusieurs fois (create + publish).
      // Ici on appelle seulement supervisorPublish donc 1 seul appel.
      expect(versioningSpy.createSaleVersion).toHaveBeenCalled();
      const lastCall = versioningSpy.createSaleVersion.mock.calls.pop()[0];
      expect(lastCall.eventType).toBe('published');
      expect(lastCall.metadata?.publishedVia).toBe('supervisor_publish_shortcut');
    });

    test('safeCreateSaleVersion ne propage PAS une erreur de versioning (best-effort)', async () => {
      versioningSpy.createSaleVersion.mockRejectedValueOnce(
        new Error('Simulated versioning failure'),
      );
      salesRepo.save = jest.fn((s) => Promise.resolve({ ...s, id: 'new-sale-id' }));
      dataSource.query.mockResolvedValue([]);

      // Ne doit PAS throw même si createSaleVersion échoue
      await expect(
        service.create({ title: 'Test' }, { sub: 'user-1', role: 'admin' }),
      ).resolves.toBeDefined();
    });
  });

  /* ───────────── PHASE 3E — Soft delete ───────────── */

  describe('PHASE 3E — remove() fait un SOFT DELETE', () => {
    test('remove() ne supprime PAS physiquement — set deletedAt + deletedBy + deletedReason', async () => {
      const sale = makeSale({ status: 'preparation' });
      salesRepo.findOne.mockResolvedValue(sale);
      let savedSale: any = null;
      salesRepo.save = jest.fn((s) => {
        savedSale = s;
        return Promise.resolve(s);
      });
      // remove() NE doit PAS appeler salesRepository.remove (hard delete)
      salesRepo.remove = jest.fn();

      const result = await service.remove(
        '11111111-1111-1111-1111-111111111111',
        { sub: 'user-admin', role: 'admin' },
        'Fraude détectée',
      );

      expect(salesRepo.remove).not.toHaveBeenCalled(); // pas de DELETE physique
      expect(savedSale).not.toBeNull();
      expect(savedSale.deletedAt).toBeInstanceOf(Date);
      expect(savedSale.deletedBy).toBe('user-admin');
      expect(savedSale.deletedReason).toBe('Fraude détectée');
      expect((result as any).softDeleted).toBe(true);
    });

    test('remove() soft-delete EN CASCADE les lots liés (bug 2026-08-04)', async () => {
      const sale = makeSale({ status: 'preparation' });
      salesRepo.findOne.mockResolvedValue(sale);
      salesRepo.save = jest.fn((s) => Promise.resolve(s));
      // L'UPDATE des lots renvoie les ids soft-deleted (RETURNING id).
      dataSource.query.mockImplementation((sql: string) => {
        if (/UPDATE\s+mazadtn\.lots/i.test(sql) && /deleted_at/i.test(sql)) {
          return Promise.resolve([{ id: 'lot-1' }, { id: 'lot-2' }]);
        }
        return Promise.resolve([]);
      });

      const result = await service.remove(
        '11111111-1111-1111-1111-111111111111',
        { sub: 'user-admin', role: 'admin' },
      );

      // Un UPDATE lots ... SET deleted_at ... WHERE sale_id a bien été émis
      const lotsUpdate = dataSource.query.mock.calls.find(
        (c: any[]) =>
          /UPDATE\s+mazadtn\.lots/i.test(String(c[0])) &&
          /deleted_at/i.test(String(c[0])) &&
          /sale_id\s*=\s*\$1/i.test(String(c[0])),
      );
      expect(lotsUpdate).toBeDefined();
      expect(lotsUpdate[1]).toEqual(['11111111-1111-1111-1111-111111111111']);
      expect((result as any).deletedLots).toBe(2);
    });

    test('remove() refuse si vente déjà supprimée', async () => {
      const sale = makeSale({ status: 'preparation' });
      (sale as any).deletedAt = new Date('2026-01-01');
      salesRepo.findOne.mockResolvedValue(sale);

      await expect(
        service.remove('11111111-1111-1111-1111-111111111111'),
      ).rejects.toThrow(/déjà supprimée/);
    });

    test('remove() refuse si statut LOCKED (active, published, etc.)', async () => {
      const sale = makeSale({ status: 'active' });
      salesRepo.findOne.mockResolvedValue(sale);

      await expect(
        service.remove('11111111-1111-1111-1111-111111111111'),
      ).rejects.toThrow(/clôturée\/publiée/);
    });
  });

  /* ───────────── QW4 — create peuple created_by_role ───────────── */

  describe('QW4 — create() peuple created_by_role', () => {
    test('createdByRole est mis à "bailiff" si l\'acteur a role "bailiff"', async () => {
      let savedSale: any = null;
      salesRepo.save = jest.fn((s) => {
        savedSale = s;
        return Promise.resolve(s);
      });
      dataSource.query.mockResolvedValue([]);

      await service.create(
        {
          title: 'Vente créée par huissier',
        },
        { sub: 'user-bailiff-1', role: 'bailiff', email: 'huissier@test.tn' },
      );

      expect(savedSale).not.toBeNull();
      expect(savedSale.createdBy).toBe('user-bailiff-1');
      expect(savedSale.createdByRole).toBe('bailiff');
    });

    test('createdByRole est "supervisor" si role "supervisor"', async () => {
      let savedSale: any = null;
      salesRepo.save = jest.fn((s) => {
        savedSale = s;
        return Promise.resolve(s);
      });
      dataSource.query.mockResolvedValue([]);

      await service.create(
        { title: 'Vente créée par superviseur' },
        { sub: 'user-sup-1', role: 'supervisor' },
      );

      expect(savedSale.createdByRole).toBe('supervisor');
    });

    test('createdByRole est null si pas d\'acteur', async () => {
      let savedSale: any = null;
      salesRepo.save = jest.fn((s) => {
        savedSale = s;
        return Promise.resolve(s);
      });
      dataSource.query.mockResolvedValue([]);

      await service.create({ title: 'Vente sans acteur' });

      expect(savedSale.createdByRole).toBeNull();
    });
  });
});
