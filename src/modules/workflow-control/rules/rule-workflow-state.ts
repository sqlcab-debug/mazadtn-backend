/**
 * Règles d'état workflow (Phase 2 — 2026-05-23)
 *
 * Vérifient la cohérence du statut de vente face aux conditions métier.
 */
import { WorkflowViolation } from '../dto/workflow-violation.dto';
import { ValidationContext } from './index';

/** Vente "ended" / "closed" doit avoir endsAt ≤ NOW. */
export function ruleEndedSaleHasPastEndDate(
  sale: any,
  ctx: ValidationContext,
): WorkflowViolation[] {
  const status = String(sale.status || '').toLowerCase();
  if (status !== 'closed' && status !== 'ended') return [];
  const endsAt = sale.ends_at || sale.endsAt;
  if (!endsAt) {
    return [{
      code: 'WORKFLOW_CLOSED_NO_END_DATE',
      severity: 'medium',
      category: 'workflow',
      title: 'Vente clôturée sans date de fin',
      description: `Statut "${status}" mais aucune ends_at — impossible de justifier la clôture.`,
      blocking: false,
    }];
  }
  const endMs = new Date(endsAt).getTime();
  if (!Number.isNaN(endMs) && endMs > ctx.now) {
    return [{
      code: 'WORKFLOW_CLOSED_BEFORE_END',
      severity: 'high',
      category: 'workflow',
      title: 'Vente clôturée avant sa date de fin',
      description: `Statut "${status}" mais ends_at (${new Date(endMs).toISOString()}) est encore futur. Possible clôture manuelle non audit.`,
      evidence: { endsAt, nowIso: new Date(ctx.now).toISOString() },
      blocking: false,
    }];
  }
  return [];
}

/** Vente "active" doit avoir startsAt ≤ NOW. */
export function ruleActiveSaleStartedInPast(
  sale: any,
  ctx: ValidationContext,
): WorkflowViolation[] {
  const status = String(sale.status || '').toLowerCase();
  if (status !== 'active') return [];
  const startsAt = sale.starts_at || sale.startsAt;
  if (!startsAt) {
    return [{
      code: 'WORKFLOW_ACTIVE_NO_START_DATE',
      severity: 'high',
      category: 'workflow',
      title: 'Vente active sans date de début',
      description: 'Statut "active" mais starts_at est NULL — incohérent.',
      blocking: false,
    }];
  }
  const startMs = new Date(startsAt).getTime();
  if (!Number.isNaN(startMs) && startMs > ctx.now) {
    return [{
      code: 'WORKFLOW_ACTIVE_BEFORE_START',
      severity: 'high',
      category: 'workflow',
      title: 'Vente active dont la date de début est future',
      description: `Statut "active" mais starts_at (${new Date(startMs).toISOString()}) est dans le futur. Devrait être "upcoming".`,
      evidence: { startsAt, nowIso: new Date(ctx.now).toISOString() },
      blocking: false,
      autoFixable: true,
    }];
  }
  return [];
}

/** Vente soft-deleted ne doit pas être en statut public. */
export function ruleDeletedNotPublic(sale: any): WorkflowViolation[] {
  if (!sale.deleted_at) return [];
  const status = String(sale.status || '').toLowerCase();
  const publicStatuses = ['active', 'upcoming', 'published'];
  if (publicStatuses.includes(status)) {
    return [{
      code: 'WORKFLOW_DELETED_BUT_PUBLIC',
      severity: 'high',
      category: 'workflow',
      title: 'Vente soft-deleted mais en statut public',
      description: `deleted_at=${sale.deleted_at} mais status="${status}". Incohérence visible côté catalogue.`,
      blocking: false,
    }];
  }
  return [];
}
