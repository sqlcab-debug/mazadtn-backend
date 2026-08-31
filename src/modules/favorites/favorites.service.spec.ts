import { FavoritesService } from './favorites.service';

function make(enabled: boolean) {
  const queries: Array<{ sql: string; params: any[] }> = [];
  const ds: any = {
    query: jest.fn(async (sql: string, params: any[]) => {
      queries.push({ sql, params });
      if (/SELECT lot_id/i.test(sql)) return [{ lot_id: 'lot-1' }];
      return [];
    }),
  };
  const config: any = { isFavoritesEnabled: jest.fn(async () => enabled) };
  const emitted: any[] = [];
  const events: any = { emit: jest.fn((ch: string, msg: any) => emitted.push({ ch, msg })) };
  const svc = new FavoritesService(ds, config, events);
  return { svc, ds, emitted, queries };
}

describe('FavoritesService — gating & inertie du flag', () => {
  it('OFF : add() est un no-op (aucune requête, aucun event)', async () => {
    const { svc, ds, emitted } = make(false);
    const r = await svc.add('u1', 'lot-1');
    expect(r).toEqual({ enabled: false, favorited: false });
    expect(ds.query).not.toHaveBeenCalled();
    expect(emitted.length).toBe(0);
  });

  it('OFF : list() renvoie vide sans requête', async () => {
    const { svc, ds } = make(false);
    const r = await svc.list('u1');
    expect(r).toEqual({ enabled: false, lotIds: [] });
    expect(ds.query).not.toHaveBeenCalled();
  });

  it('ON : add() écrit en base et émet lot.favorited', async () => {
    const { svc, ds, emitted } = make(true);
    const r = await svc.add('u1', 'lot-1', 'lot_detail');
    expect(r).toEqual({ enabled: true, favorited: true });
    expect(ds.query).toHaveBeenCalled();
    expect(emitted.some((e) => e.ch === 'growth.domain-event' && e.msg?.type === 'lot.favorited')).toBe(true);
  });

  it('ON : remove() émet lot.unfavorited', async () => {
    const { svc, emitted } = make(true);
    const r = await svc.remove('u1', 'lot-1');
    expect(r).toEqual({ enabled: true, favorited: false });
    expect(emitted.some((e) => e.msg?.type === 'lot.unfavorited')).toBe(true);
  });

  it('ON : list() renvoie les lot_id', async () => {
    const { svc } = make(true);
    const r = await svc.list('u1');
    expect(r.enabled).toBe(true);
    expect(r.lotIds).toContain('lot-1');
  });

  it('ON : merge ne traite que des UUID plausibles (rejette le bruit)', async () => {
    const { svc } = make(true);
    const u1 = '11111111-1111-1111-1111-111111111111';
    const u2 = '22222222-2222-2222-2222-222222222222';
    const r = await svc.merge('u1', [u1, 'x', '', 'not-a-uuid', u2]);
    expect(r.enabled).toBe(true);
    expect(r.merged).toBe(2); // seuls les 2 UUID valides sont fusionnés
  });
});
