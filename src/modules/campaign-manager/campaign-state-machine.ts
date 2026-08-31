/**
 * Phase 2 — State machine DÉTERMINISTE du Campaign Plan.
 * Aucun état ne signifie « publié réellement ». DRY_RUN_EXECUTED = simulation validée.
 */
export type CampaignStatus =
  | 'DRAFT'
  | 'READY_FOR_REVIEW'
  | 'APPROVED'
  | 'SCHEDULED'
  | 'DRY_RUN_READY'
  | 'DRY_RUN_EXECUTED'
  | 'PAUSED'
  | 'CANCELLED'
  | 'COMPLETED'
  | 'FAILED';

const TRANSITIONS: Record<CampaignStatus, CampaignStatus[]> = {
  DRAFT: ['READY_FOR_REVIEW', 'CANCELLED'],
  READY_FOR_REVIEW: ['APPROVED', 'DRAFT', 'CANCELLED'],
  APPROVED: ['SCHEDULED', 'DRY_RUN_READY', 'CANCELLED'],
  SCHEDULED: ['DRY_RUN_READY', 'PAUSED', 'CANCELLED'],
  DRY_RUN_READY: ['DRY_RUN_EXECUTED', 'PAUSED', 'CANCELLED', 'FAILED'],
  DRY_RUN_EXECUTED: ['COMPLETED', 'PAUSED', 'CANCELLED'],
  PAUSED: ['SCHEDULED', 'DRY_RUN_READY', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  FAILED: ['DRAFT', 'CANCELLED'],
};

/** États terminaux. */
export const TERMINAL: CampaignStatus[] = ['COMPLETED', 'CANCELLED'];

export function canTransition(from: CampaignStatus, to: CampaignStatus): boolean {
  return (TRANSITIONS[from] || []).includes(to);
}

export function assertTransition(from: CampaignStatus, to: CampaignStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Transition invalide: ${from} → ${to}`);
  }
}

/** Aucun état Phase 2 ne correspond à une publication externe réelle. */
export function isPublishedState(_: CampaignStatus): false {
  return false;
}
