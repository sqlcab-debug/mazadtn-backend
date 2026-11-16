/**
 * P0-1 (D2) — Portage des patches runtime upc + pSupAccess, sous flag
 * BAILIFF_SUPERVISOR_LINK_ENABLED (OFF par défaut).
 *
 * Non-régression : flag OFF ⇒ comportement source actuel (publication directe,
 * pas d'auto-link, pas de visibilité étendue). Flag ON ⇒ comportement Sprint B
 * (soumission 'pending' + auto-link + visibilité superviseur des ventes huissier).
 * DataSource/Repository mockés — pas de base réelle.
 */
import { SalesService } from '../../src/modules/sales/sales.service';

const SAVED = { ...process.env };

function makeService(
  opts: { sellerExists?: boolean; noSupervisor?: boolean; linkExists?: boolean } = {},
) {
  const queries: { sql: string; params?: any[] }[] = [];
  const ds: any = {
    query: jest.fn(async (sql: string, params?: any[]) => {
      queries.push({ sql, params });
      if (/SELECT COUNT\(\*\)::int AS cnt FROM mazadtn\.lots/i.test(sql)) return [{ cnt: 1 }];
      if (/INSERT INTO mazadtn\.sellers/i.test(sql)) return [{ id: 'seller-new' }];
      if (/SELECT id FROM mazadtn\.sellers WHERE user_id/i.test(sql))
        return opts.sellerExists === false ? [] : [{ id: 'seller-1' }];
      if (/SELECT id FROM mazadtn\.users WHERE LOWER\(role\) = 'supervisor'/i.test(sql))
        return opts.noSupervisor ? [] : [{ id: 'sup-1' }];
      if (/SELECT 1 FROM mazadtn\.supervisor_sellers/i.test(sql))
        return opts.linkExists ? [{ ok: 1 }] : [];
      if (/INSERT INTO mazadtn\.supervisor_sellers/i.test(sql)) return [];
      if (/UPDATE mazadtn\.lots/i.test(sql)) return [];
      if (/FROM mazadtn\.sale_references/i.test(sql)) return [];
      if (/FROM mazadtn\.supervisor_sellers ss/i.test(sql)) return [{ sale_id: 'x' }];
      return [];
    }),
  };
  const saved: { status: string }[] = [];
  const repo: any = {
    findOne: jest.fn(async () => ({
      id: 'sale-1',
      status: 'draft',
      createdBy: 'bailiff-1',
      startsAt: null,
      endsAt: null,
    })),
    save: jest.fn(async (s: any) => {
      saved.push({ status: s.status });
      return s;
    }),
  };
  const svc = new SalesService(repo, {} as any, ds);
  return { svc, ds, repo, queries, saved };
}

const bailiffActor = { role: 'auctioneer', sub: 'bailiff-1' };

describe('P0-1 (D2) — upc port (setUpcoming)', () => {
  afterEach(() => {
    process.env = { ...SAVED };
  });

  it('flag OFF (défaut): comportement source — publie (active), PAS d\'auto-link', async () => {
    process.env.BAILIFF_SUPERVISOR_LINK_ENABLED = 'false';
    const { svc, queries, saved } = makeService();
    await svc.setUpcoming('sale-1', bailiffActor);
    expect(saved.map((s) => s.status)).toContain('active'); // startsAt null → active
    expect(saved.map((s) => s.status)).not.toContain('pending');
    expect(queries.some((q) => /INSERT INTO mazadtn\.supervisor_sellers/i.test(q.sql))).toBe(false);
  });

  it('flag ON: Sprint B — soumet (pending) + auto-link, NE publie PAS', async () => {
    process.env.BAILIFF_SUPERVISOR_LINK_ENABLED = 'true';
    const { svc, queries, saved } = makeService();
    await svc.setUpcoming('sale-1', bailiffActor);
    expect(saved.map((s) => s.status)).toContain('pending');
    expect(saved.map((s) => s.status)).not.toContain('active');
    expect(queries.some((q) => /INSERT INTO mazadtn\.supervisor_sellers/i.test(q.sql))).toBe(true);
  });
});

describe('P0-1 (D2) — pSupAccess port (getSupervisorSaleIds)', () => {
  afterEach(() => {
    process.env = { ...SAVED };
  });

  it('flag OFF: SQL SANS la branche huissier rattaché', async () => {
    process.env.BAILIFF_SUPERVISOR_LINK_ENABLED = 'false';
    const { svc, queries } = makeService();
    await (svc as any).getSupervisorSaleIds('sup-1');
    const q = queries.find((x) => /FROM mazadtn\.supervisor_sellers ss/i.test(x.sql));
    expect(q).toBeDefined();
    expect(q!.sql).not.toMatch(/sel2\.user_id = s\.created_by/);
  });

  it('flag ON: SQL AVEC la branche huissier rattaché', async () => {
    process.env.BAILIFF_SUPERVISOR_LINK_ENABLED = 'true';
    const { svc, queries } = makeService();
    await (svc as any).getSupervisorSaleIds('sup-1');
    const q = queries.find((x) => /FROM mazadtn\.supervisor_sellers ss/i.test(x.sql));
    expect(q!.sql).toMatch(/sel2\.user_id = s\.created_by/);
  });
});

describe('P0-1 (D2) — autoLinkBailiffToSupervisor', () => {
  afterEach(() => {
    process.env = { ...SAVED };
  });

  it('crée le seller s\'il n\'existe pas, puis le lien', async () => {
    const { svc, queries } = makeService({ sellerExists: false });
    await (svc as any).autoLinkBailiffToSupervisor('bailiff-1');
    expect(queries.some((q) => /INSERT INTO mazadtn\.sellers/i.test(q.sql))).toBe(true);
    expect(queries.some((q) => /INSERT INTO mazadtn\.supervisor_sellers/i.test(q.sql))).toBe(true);
  });

  it('ne duplique pas le lien s\'il existe déjà', async () => {
    const { svc, queries } = makeService({ linkExists: true });
    await (svc as any).autoLinkBailiffToSupervisor('bailiff-1');
    expect(queries.some((q) => /INSERT INTO mazadtn\.supervisor_sellers/i.test(q.sql))).toBe(false);
  });

  it('aucun superviseur → pas de lien, pas d\'exception (best-effort)', async () => {
    const { svc, queries } = makeService({ noSupervisor: true });
    await expect((svc as any).autoLinkBailiffToSupervisor('bailiff-1')).resolves.toBeUndefined();
    expect(queries.some((q) => /INSERT INTO mazadtn\.supervisor_sellers/i.test(q.sql))).toBe(false);
  });

  it('userId vide → no-op', async () => {
    const { svc, queries } = makeService();
    await (svc as any).autoLinkBailiffToSupervisor('');
    expect(queries.length).toBe(0);
  });
});
