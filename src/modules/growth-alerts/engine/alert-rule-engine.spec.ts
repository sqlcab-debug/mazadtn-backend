import { AlertRuleEngineService, AlertRule, LotContext } from './alert-rule-engine.service';
import { AlertRuleType } from '../growth-alerts.constants';

/** G1.1 — Évaluateur PUR de règles (aucune I/O). */
describe('G1.1 AlertRuleEngineService', () => {
  const engine = new AlertRuleEngineService();
  const rule = (type: AlertRuleType, config: any): AlertRule => ({
    id: 'r1', user_id: 'u1', rule_type: type, config, channel: 'email', priority: 'P2', is_active: true,
  });
  const ctx: LotContext = {
    lotId: 'L1', saleId: 'S1', categoryId: 'cat-42', brand: 'Peugeot', model: '208',
    city: 'Tunis', price: 15000, sellerId: 'sel-1', bailiffId: 'b-1', saleType: 'standard',
    status: 'active', title: 'Voiture Peugeot 208 occasion', description: 'très bon état',
    startsAt: '2026-07-10T09:00:00.000Z', endsAt: null,
  };

  it('CATEGORY : match si categoryId dans la liste', () => {
    expect(engine.evaluate(rule(AlertRuleType.CATEGORY, { categoryIds: ['cat-42'] }), ctx).matched).toBe(true);
    expect(engine.evaluate(rule(AlertRuleType.CATEGORY, { categoryId: 'cat-99' }), ctx).matched).toBe(false);
  });

  it('KEYWORD : match ILIKE sur titre/description', () => {
    expect(engine.evaluate(rule(AlertRuleType.KEYWORD, { keyword: 'peugeot' }), ctx).matched).toBe(true);
    expect(engine.evaluate(rule(AlertRuleType.KEYWORD, { keyword: 'tracteur' }), ctx).matched).toBe(false);
  });

  it('PRICE_MIN / PRICE_MAX : bornes de prix', () => {
    expect(engine.evaluate(rule(AlertRuleType.PRICE_MIN, { value: 10000 }), ctx).matched).toBe(true);
    expect(engine.evaluate(rule(AlertRuleType.PRICE_MIN, { value: 20000 }), ctx).matched).toBe(false);
    expect(engine.evaluate(rule(AlertRuleType.PRICE_MAX, { value: 20000 }), ctx).matched).toBe(true);
    expect(engine.evaluate(rule(AlertRuleType.PRICE_MAX, { value: 10000 }), ctx).matched).toBe(false);
  });

  it('CITY / SALE_TYPE : égalité insensible à la casse', () => {
    expect(engine.evaluate(rule(AlertRuleType.CITY, { city: 'tunis' }), ctx).matched).toBe(true);
    expect(engine.evaluate(rule(AlertRuleType.SALE_TYPE, { saleType: 'standard' }), ctx).matched).toBe(true);
    expect(engine.evaluate(rule(AlertRuleType.SALE_TYPE, { saleType: 'flash' }), ctx).matched).toBe(false);
  });

  it('DATE : fenêtre startsAt', () => {
    expect(engine.evaluate(rule(AlertRuleType.DATE, { from: '2026-07-01', to: '2026-07-31' }), ctx).matched).toBe(true);
    expect(engine.evaluate(rule(AlertRuleType.DATE, { from: '2026-08-01' }), ctx).matched).toBe(false);
  });

  it('Types relationnels (SEGMENT/FAVORITES/…) → non gérés ici (false)', () => {
    expect(engine.evaluate(rule(AlertRuleType.SEGMENT, { segmentId: 's' }), ctx).matched).toBe(false);
    expect(engine.evaluate(rule(AlertRuleType.FAVORITES, {}), ctx).matched).toBe(false);
  });

  it('produit des raisons lisibles quand match', () => {
    const r = engine.evaluate(rule(AlertRuleType.KEYWORD, { keyword: 'peugeot' }), ctx);
    expect(r.reasons.length).toBeGreaterThan(0);
  });
});
