import { AdminBadgesService } from './admin-badges.service';

/**
 * Tests unitaires (sans DB) de l'orchestration des pastilles de nouveautés :
 * flag-gating, agrégation des totaux de groupe, rejet des id forgés, acquittement
 * idempotent (ON CONFLICT), et reflet serveur de la pagination 12 → 7.
 *
 * Le SQL lui-même (comptages/baseline/anti-jointure) est validé en recette DB (DEV),
 * non ici : le DataSource est simulé par routage sur le texte de la requête.
 */
const ADMIN = '11111111-1111-4111-8111-111111111111';
const UUID1 = '22222222-2222-4222-8222-222222222222';
const UUID2 = '33333333-3333-4333-8333-333333333333';

function makeDS(handlers: {
  countRows?: Array<Array<{ menu_key: string; n: number }>>; // file FIFO de réponses getCounts
  existing?: string[]; // ids existants pour l'access-check
  onInsert?: (sql: string, params: any[]) => void;
  onAckQuery?: (sql: string) => void;
}) {
  const countQueue = [...(handlers.countRows || [])];
  const ds: any = {
    query: jest.fn(async (sql: string, params?: any[]) => {
      if (/admin_badge_config/.test(sql)) {
        return [{ activated_at: new Date('2020-01-01T00:00:00Z') }];
      }
      if (/COUNT\(\*\)::int AS n/.test(sql)) {
        return countQueue.length > 1 ? countQueue.shift() : countQueue[0] || [];
      }
      if (/ANY\(\$1::uuid\[\]\)/.test(sql)) {
        const asked: string[] = (params?.[0] as string[]) || [];
        const ex = new Set(handlers.existing || []);
        return asked.filter((id) => ex.has(id)).map((id) => ({ id }));
      }
      if (/INSERT INTO mazadtn\.admin_badge_ack/.test(sql)) {
        handlers.onInsert?.(sql, params || []);
        return [];
      }
      if (/AS event_id/.test(sql)) {
        return [];
      }
      return [];
    }),
  };
  return ds;
}

describe('AdminBadgesService', () => {
  const OLD = process.env.ADMIN_BADGES_ENABLED;
  afterEach(() => {
    if (OLD === undefined) delete process.env.ADMIN_BADGES_ENABLED;
    else process.env.ADMIN_BADGES_ENABLED = OLD;
    jest.restoreAllMocks();
  });

  it('INERTE quand le flag est OFF : aucune requête, compteurs vides', async () => {
    delete process.env.ADMIN_BADGES_ENABLED;
    const ds = makeDS({});
    const svc = new AdminBadgesService(ds);
    const res = await svc.getCounts(ADMIN);
    expect(res.enabled).toBe(false);
    expect(res.counts).toEqual({});
    expect(ds.query).not.toHaveBeenCalled();
  });

  it('rejette un adminId non-uuid sans requête', async () => {
    process.env.ADMIN_BADGES_ENABLED = 'true';
    const ds = makeDS({});
    const svc = new AdminBadgesService(ds);
    const res = await svc.getCounts('not-a-uuid');
    expect(res.enabled).toBe(false);
    expect(ds.query).not.toHaveBeenCalled();
  });

  it('agrège les totaux de groupe par section (dédup par menu canonique)', async () => {
    process.env.ADMIN_BADGES_ENABLED = 'true';
    const ds = makeDS({
      countRows: [
        [
          { menu_key: 'support', n: 3 },
          { menu_key: 'lot-questions', n: 2 },
          { menu_key: 'fraud-control', n: 1 },
          { menu_key: 'validation-huissier', n: 4 },
          { menu_key: 'cancellations', n: 5 },
        ],
      ],
    });
    const svc = new AdminBadgesService(ds);
    const res = await svc.getCounts(ADMIN);
    expect(res.enabled).toBe(true);
    expect(res.counts['support']).toBe(3);
    // exploitation = support(3) + lot-questions(2) + fraud-control(1) = 6
    expect(res.groups['exploitation']).toBe(6);
    expect(res.groups['validation']).toBe(4);
    expect(res.groups['ventes']).toBe(5);
  });

  it('ack: rejette les id forgés / hors signal / pk non-uuid (aucun insert)', async () => {
    process.env.ADMIN_BADGES_ENABLED = 'true';
    let inserted = false;
    const ds = makeDS({
      countRows: [[]],
      existing: [], // rien n'existe
      onInsert: () => (inserted = true),
    });
    const svc = new AdminBadgesService(ds);
    const res = await svc.ack(ADMIN, [
      'support:not-a-uuid', // pk invalide
      'bogus-menu:' + UUID1, // menu inconnu
      'support', // pas de ':'
      'support:' + UUID1, // valide mais inexistant (access-check vide)
    ]);
    expect(res.acked).toBe(0);
    expect(inserted).toBe(false);
  });

  it('ack: acquitte uniquement les événements affichés qui existent (idempotent, ON CONFLICT)', async () => {
    process.env.ADMIN_BADGES_ENABLED = 'true';
    let insertSql = '';
    let insertParams: any[] = [];
    // getCounts est appelé 2x dans ack (avant/après). 1er = 12, 2e = 7 → reflet pagination.
    const ds = makeDS({
      countRows: [
        [{ menu_key: 'support', n: 12 }],
        [{ menu_key: 'support', n: 7 }],
      ],
      existing: [UUID1, UUID2],
      onInsert: (sql, params) => {
        insertSql = sql;
        insertParams = params;
      },
    });
    const svc = new AdminBadgesService(ds);
    const res = await svc.ack(ADMIN, ['support:' + UUID1, 'support:' + UUID2]);
    // 2 événements affichés et existants → acquittés
    expect(res.acked).toBe(2);
    // le compteur renvoyé reflète le serveur APRÈS acquittement (12 → 7)
    expect(res.counts['support']).toBe(7);
    // idempotence garantie par la clause ON CONFLICT
    expect(insertSql).toMatch(/ON CONFLICT \(admin_id, event_id\) DO NOTHING/);
    // 1er param = adminId, puis (menuKey, eventId) par cible
    expect(insertParams[0]).toBe(ADMIN);
    expect(insertParams).toContain('support:' + UUID1);
    expect(insertParams).toContain('support:' + UUID2);
  });

  it('ack: régression baseline — n\'écrit PAS un événement antérieur à la baseline (parité ack⟺compteur)', async () => {
    process.env.ADMIN_BADGES_ENABLED = 'true';
    const PRE_BASELINE = '44444444-4444-4444-8444-444444444444'; // historique, affiché mais non éligible
    const insertedIds: string[] = [];
    // L'access-check SQL filtre ACTIF **ET** > baseline ⇒ seul UUID1 (éligible) est renvoyé ;
    // PRE_BASELINE n'est pas dans `existing` (exclu par la clause baseline).
    const ds = makeDS({
      countRows: [[{ menu_key: 'lot-questions', n: 12 }], [{ menu_key: 'lot-questions', n: 0 }]],
      existing: [UUID1],
      onInsert: (_sql, params) => {
        for (const p of params) if (typeof p === 'string' && p.startsWith('lot-questions:')) insertedIds.push(p);
      },
    });
    const svc = new AdminBadgesService(ds);
    // Le panneau envoie les 2 lignes AFFICHÉES (1 éligible + 1 historique).
    const res = await svc.ack(ADMIN, ['lot-questions:' + UUID1, 'lot-questions:' + PRE_BASELINE]);
    // Seul l'événement éligible est acquitté ; l'historique est refusé (jamais écrit).
    expect(res.acked).toBe(1);
    expect(insertedIds).toContain('lot-questions:' + UUID1);
    expect(insertedIds).not.toContain('lot-questions:' + PRE_BASELINE);
    // Le SQL d'access-check porte bien le filtre baseline aligné sur le compteur.
    const accessCheckCall = ds.query.mock.calls.find(
      (c: any[]) => /ANY\(\$1::uuid\[\]\)/.test(c[0]),
    );
    expect(accessCheckCall).toBeDefined();
    expect(accessCheckCall[0]).toMatch(/\) > \$2/); // (tsExpr) > $2 (baseline)
  });

  it('listEvents: menu inconnu → liste vide, pas de requête de contenu', async () => {
    process.env.ADMIN_BADGES_ENABLED = 'true';
    const ds = makeDS({});
    const svc = new AdminBadgesService(ds);
    const res = await svc.listEvents(ADMIN, 'inexistant', 5, 0);
    expect(res.eventIds).toEqual([]);
  });
});
