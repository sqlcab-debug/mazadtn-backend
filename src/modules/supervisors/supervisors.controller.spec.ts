/**
 * SupervisorsController — garde anti-régression : les ventes soft-deleted
 * (admin ou autre) NE DOIVENT JAMAIS apparaître dans les surfaces superviseur.
 * Bug 2026-08-04 : une vente supprimée côté admin restait visible côté superviseur
 * (getSupervisorSales / getMyCorrections filtraient sans `deleted_at IS NULL`).
 */
import { SupervisorsController } from './supervisors.controller';

function makeController(queryImpl: (sql: string, params?: any[]) => any) {
  // query() renvoie toujours une Promise (certaines routes chaînent .catch()).
  const ds: any = {
    query: jest.fn((sql: string, params?: any[]) =>
      Promise.resolve(queryImpl(sql, params)),
    ),
  };
  const ctrl = new SupervisorsController(ds);
  return { ctrl, ds };
}

describe('SupervisorsController — exclusion des ventes soft-deleted', () => {
  const SUP = '11111111-1111-1111-1111-111111111111';

  it('getSupervisorSales filtre deleted_at IS NULL', async () => {
    const { ctrl, ds } = makeController(() => []);
    await ctrl.getSupervisorSales(SUP);
    const sql = ds.query.mock.calls[0][0] as string;
    expect(sql).toContain('mazadtn.sales');
    expect(sql.replace(/\s+/g, ' ')).toContain('s.deleted_at IS NULL');
  });

  it('getSupervisorSales ne renvoie PAS une vente supprimée (simulation moteur)', async () => {
    // Le mock applique réellement le filtre deleted_at pour prouver l'exclusion.
    const rows = [
      { id: 'active-1', title: 'Vente active', status: 'active', deleted_at: null },
      { id: 'deleted-1', title: 'Vente supprimée', status: 'draft', deleted_at: new Date() },
    ];
    const { ctrl } = makeController((sql: string) => {
      const applyDeletedFilter = sql.replace(/\s+/g, ' ').includes('s.deleted_at IS NULL');
      return rows.filter((r) => (applyDeletedFilter ? r.deleted_at == null : true));
    });
    const res = await ctrl.getSupervisorSales(SUP);
    expect(res.map((r: any) => r.id)).toEqual(['active-1']);
    expect(res.find((r: any) => r.id === 'deleted-1')).toBeUndefined();
  });

  it('getMyCorrections filtre deleted_at IS NULL (pas de correction sur vente supprimée)', async () => {
    const { ctrl, ds } = makeController(() => []);
    // Admin → périmètre global (pas de filtre sale_id) : on vérifie juste le filtre deleted_at.
    await ctrl.getMyCorrections({ user: { role: 'admin', id: SUP } } as any);
    const sql = ds.query.mock.calls[0][0] as string;
    expect(sql.replace(/\s+/g, ' ')).toContain('s.deleted_at IS NULL');
  });
});
