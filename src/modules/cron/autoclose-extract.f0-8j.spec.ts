import { extractClosedSaleIds } from './lot-close.util';

/**
 * F0.8J — Régression AutoClose. `DataSource.query('UPDATE ... RETURNING id')`
 * renvoie un tuple [rows, affectedCount]. Vérifie le démêlage + le filtrage.
 */
describe('F0.8J — extractClosedSaleIds', () => {
  it('démêle le tuple [rows, affectedCount] (forme réelle TypeORM UPDATE…RETURNING)', () => {
    const result = [
      [{ id: '11111111-1111-1111-1111-111111111111' }, { id: '22222222-2222-2222-2222-222222222222' }],
      2,
    ];
    expect(extractClosedSaleIds(result)).toEqual([
      '11111111-1111-1111-1111-111111111111',
      '22222222-2222-2222-2222-222222222222',
    ]);
  });

  it('renvoie [] pour 0 ligne affectée (tuple [[], 0]) — corrige le faux « 2 vente(s) »', () => {
    expect(extractClosedSaleIds([[], 0])).toEqual([]);
  });

  it('tolère aussi un tableau de lignes brut (robustesse multi-version)', () => {
    expect(extractClosedSaleIds([{ id: 'abc' }])).toEqual(['abc']);
  });

  it('filtre les ids vides / non-string (plus de « ids vides » dans les logs)', () => {
    const result = [[{ id: '' }, { id: null }, { id: undefined }, { id: 'valid-id' }], 4];
    expect(extractClosedSaleIds(result)).toEqual(['valid-id']);
  });

  it('renvoie [] pour des entrées inattendues (null/undefined/objet)', () => {
    expect(extractClosedSaleIds(null)).toEqual([]);
    expect(extractClosedSaleIds(undefined)).toEqual([]);
    expect(extractClosedSaleIds({})).toEqual([]);
  });
});
