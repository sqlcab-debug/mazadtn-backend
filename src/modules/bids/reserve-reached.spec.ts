/**
 * Règle réserve/meneur (2026-11) — prédicat pur `isReserveReachedEffective`.
 * Le seuil s'évalue sur le prix EFFECTIF ; un lot SANS réserve n'est jamais bloqué.
 */
import { isReserveReachedEffective, isReserveMet } from '../../common/reserve.util';

describe('isReserveReachedEffective', () => {
  it('pas de réserve (null) → false (blocage meneur inapplicable)', () => {
    expect(isReserveReachedEffective(1000, null)).toBe(false);
  });
  it('pas de réserve (0) → false', () => {
    expect(isReserveReachedEffective(1000, 0)).toBe(false);
  });
  it("pas de réserve ('') → false", () => {
    expect(isReserveReachedEffective(1000, '')).toBe(false);
  });
  it('prix effectif < réserve → false', () => {
    expect(isReserveReachedEffective(400, 500)).toBe(false);
  });
  it('prix effectif = réserve → true (atteinte exacte)', () => {
    expect(isReserveReachedEffective(500, 500)).toBe(true);
  });
  it('prix effectif > réserve → true (dépassement)', () => {
    expect(isReserveReachedEffective(600, 500)).toBe(true);
  });
  it('prix illisible avec réserve définie → false (prudence)', () => {
    expect(isReserveReachedEffective('abc', 500)).toBe(false);
  });
  it('distinct de isReserveMet : sans réserve, Reached=false mais Met=true', () => {
    expect(isReserveReachedEffective(100, null)).toBe(false);
    expect(isReserveMet(100, null)).toBe(true);
  });
  it('le seuil est le prix effectif, pas un plafond privé (documentation)', () => {
    // currentPrice (effectif) 400 < réserve 500 → false même si un plafond privé 900 existe.
    const currentPrice = 400; const reserve = 500;
    expect(isReserveReachedEffective(currentPrice, reserve)).toBe(false);
  });
});
