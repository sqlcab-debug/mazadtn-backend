import { isReserveMet } from './reserve.util';

describe('isReserveMet', () => {
  describe('aucune réserve exploitable → réputée atteinte', () => {
    it.each([null, undefined, '', 0, '0', -5, 'abc', NaN])(
      'réserve=%p → true',
      (reserve) => {
        expect(isReserveMet(100, reserve as any)).toBe(true);
      },
    );
  });

  describe('réserve définie (> 0)', () => {
    it('offre > réserve → adjugé', () => {
      expect(isReserveMet(600, 500)).toBe(true);
    });

    it('offre == réserve (limite) → adjugé', () => {
      expect(isReserveMet(500, 500)).toBe(true);
    });

    it('offre < réserve → NON adjugé', () => {
      expect(isReserveMet(520, 1000)).toBe(false);
    });

    it('accepte les chaînes (numeric TypeORM)', () => {
      expect(isReserveMet('520.000', '1000.000')).toBe(false);
      expect(isReserveMet('1000.000', '1000.000')).toBe(true);
    });

    it('offre illisible avec réserve définie → NON adjugé (prudence)', () => {
      expect(isReserveMet(null, 500)).toBe(false);
      expect(isReserveMet('', 500)).toBe(false);
      expect(isReserveMet('abc', 500)).toBe(false);
    });
  });

  it('scénario du bug : Pc Dell Vastor 520 TND, réserve non atteinte', () => {
    // La meilleure enchère (520 TND) sous une réserve typique → NON adjugé.
    expect(isReserveMet(520, 800)).toBe(false);
  });
});
