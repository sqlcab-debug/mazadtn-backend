import { CancellationsService } from './cancellations.service';
import {
  ACTIVE_CANCELLATION_STATUSES,
  CancellationStatus,
} from './enums/cancellation.enums';

/**
 * Régression : GET /api/admin/cancellation-requests était autorisé au superviseur
 * (cf. @Roles du controller) mais listPending() ne branchait que sur ADMIN_ROLES /
 * SUPER_ADMIN_ROLE / BAILIFF_ROLES → le superviseur tombait dans le `else` → `1=0`
 * → toujours []. Ces tests verrouillent le comportement corrigé.
 */
describe('CancellationsService.listPending', () => {
  /** QueryBuilder chaînable qui enregistre le 1er where() et renvoie des lignes factices. */
  function makeQbSpy(rows: any[]) {
    const calls: { sql: string; params?: any }[] = [];
    const qb: any = {
      where: (sql: string, params?: any) => {
        calls.push({ sql, params });
        return qb;
      },
      orderBy: () => qb,
      limit: () => qb,
      getMany: async () => rows,
    };
    return { qb, calls };
  }

  function makeService(rows: any[]) {
    const { qb, calls } = makeQbSpy(rows);
    const repo: any = { createQueryBuilder: () => qb };
    const dataSource: any = {};
    const service = new CancellationsService(repo, dataSource);
    return { service, calls };
  }

  it.each(['supervisor', 'admin', 'super_admin', 'superadmin', 'administrator'])(
    'renvoie les demandes actives pour le rôle "%s" (pas de 1=0)',
    async (role) => {
      const rows = [{ id: 'req-1' }, { id: 'req-2' }];
      const { service, calls } = makeService(rows);

      const result = await service.listPending(role, 'user-123');

      expect(result).toEqual(rows);
      expect(calls).toHaveLength(1);
      expect(calls[0].sql).toContain('cr.status IN');
      expect(calls[0].sql).not.toContain('1=0');
      expect(calls[0].params).toEqual({ statuses: ACTIVE_CANCELLATION_STATUSES });
    },
  );

  it('filtre sur BAILIFF_PENDING pour un huissier', async () => {
    const { service, calls } = makeService([]);

    await service.listPending('bailiff', 'user-123');

    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain('cr.status = :st');
    expect(calls[0].params).toEqual({ st: CancellationStatus.BAILIFF_PENDING });
  });

  it('bloque (1=0) un rôle non autorisé', async () => {
    const { service, calls } = makeService([{ id: 'should-not-leak' }]);

    await service.listPending('buyer', 'user-123');

    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toBe('1=0');
  });
});
