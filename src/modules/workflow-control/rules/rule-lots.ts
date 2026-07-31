/**
 * Règles de validation lots (Phase 2 — 2026-05-23)
 *
 * Vérifient la cohérence des lots attachés à une vente.
 */
import { WorkflowViolation } from '../dto/workflow-violation.dto';
import { ValidationContext } from './index';

/** Au moins un lot non soft-deleted attaché. */
export function ruleLotsMinimum(sale: any, ctx: ValidationContext): WorkflowViolation[] {
  const status = String(sale.status || '').toLowerCase();
  const livingLots = (ctx.lots || []).filter((l) => !l.deleted_at);
  if (livingLots.length === 0) {
    // Bloquant si vente publique
    const publicStatuses = ['upcoming', 'active', 'published', 'sold'];
    const blocking = publicStatuses.includes(status);
    return [{
      code: 'LOTS_MINIMUM_MISSING',
      severity: blocking ? 'critical' : 'medium',
      category: 'lots',
      title: 'Vente sans aucun lot',
      description: blocking
        ? `Une vente en statut "${status}" doit contenir au moins un lot actif.`
        : 'Aucun lot attaché — la vente ne pourra pas être publiée tant qu\'un lot n\'est pas ajouté.',
      blocking,
      autoFixable: false,
    }];
  }
  return [];
}

/** Cohérence prix : startingPrice ≥ 0 sur tous les lots. */
export function ruleLotsPriceCoherence(sale: any, ctx: ValidationContext): WorkflowViolation[] {
  const out: WorkflowViolation[] = [];
  const lots = ctx.lots || [];
  for (const lot of lots) {
    const start = lot.startingPrice ?? lot.starting_price;
    if (start === null || start === undefined) continue;
    const n = Number(start);
    if (Number.isNaN(n)) {
      out.push({
        code: 'LOTS_PRICE_NOT_NUMERIC',
        severity: 'high',
        category: 'lots',
        title: 'Prix de départ non numérique',
        description: `Lot ${lot.id?.slice(0, 8)} : prix de départ = "${start}".`,
        evidence: { lotId: lot.id, value: start },
        blocking: true,
      });
      continue;
    }
    if (n < 0) {
      out.push({
        code: 'LOTS_PRICE_NEGATIVE',
        severity: 'critical',
        category: 'lots',
        title: 'Prix de départ négatif',
        description: `Lot ${lot.id?.slice(0, 8)} : prix de départ = ${n}.`,
        evidence: { lotId: lot.id, value: n },
        blocking: true,
        autoFixable: true,
      });
    }
  }
  return out;
}

/** Lots avec dates de fin postérieures à la vente. */
export function ruleLotsDatesWithinSale(sale: any, ctx: ValidationContext): WorkflowViolation[] {
  const out: WorkflowViolation[] = [];
  const saleEndsAt = sale.ends_at || sale.endsAt;
  if (!saleEndsAt) return [];
  const saleEnd = new Date(saleEndsAt).getTime();
  if (Number.isNaN(saleEnd)) return [];

  for (const lot of ctx.lots || []) {
    const lotEnd = lot.ends_at || lot.endsAt;
    if (!lotEnd) continue;
    const lotEndMs = new Date(lotEnd).getTime();
    if (!Number.isNaN(lotEndMs) && lotEndMs > saleEnd) {
      out.push({
        code: 'LOTS_DATES_BEYOND_SALE',
        severity: 'medium',
        category: 'lots',
        title: 'Date de fin de lot après la fin de vente',
        description: `Lot ${lot.id?.slice(0, 8)} : ends_at (${new Date(lotEndMs).toISOString()}) dépasse la fin de vente (${new Date(saleEnd).toISOString()}).`,
        evidence: { lotId: lot.id, lotEndsAt: lotEnd, saleEndsAt },
        blocking: false,
      });
    }
  }
  return out;
}
