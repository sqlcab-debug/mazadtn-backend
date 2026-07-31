/**
 * Workflow validation rules registry (Phase 2 — 2026-05-23)
 *
 * Toutes les règles actives du moteur de validation. Chaque règle est une
 * fonction pure prenant (sale, ctx) → WorkflowViolation[].
 *
 * Pour désactiver temporairement une règle, la commenter ici sans toucher
 * à son implémentation.
 */
import { WorkflowViolation } from '../dto/workflow-violation.dto';

// Metadata
import {
  ruleTitleRequired,
  ruleDatesCoherent,
  ruleDepositPositive,
  ruleSellerPresent,
} from './rule-metadata';

// Lots
import {
  ruleLotsMinimum,
  ruleLotsPriceCoherence,
  ruleLotsDatesWithinSale,
} from './rule-lots';

// Legal workflow
import {
  ruleBailiffValidationBeforePublish,
  ruleBailiffAssigned,
  ruleNoConflictOfInterest,
  ruleSignaturePresent,
} from './rule-legal-workflow';

// Data integrity
import {
  ruleVersioningPresent,
  ruleVersioningChainContinuous,
} from './rule-integrity';

// Workflow state
import {
  ruleEndedSaleHasPastEndDate,
  ruleActiveSaleStartedInPast,
  ruleDeletedNotPublic,
} from './rule-workflow-state';

/**
 * Contexte de validation passé à chaque règle. Pré-chargé une fois par le
 * scan engine pour éviter le N+1.
 */
export interface ValidationContext {
  lots: any[];
  saleVersions?: any[];
  legalReview?: any | null;
  legalSignatures?: any[];
  bidCount?: number;
  paymentCount?: number;
  now: number;
}

/**
 * Signature d'une règle de validation.
 */
export type ValidationRule = (
  sale: any,
  ctx: ValidationContext,
) => WorkflowViolation[];

/**
 * Registry global — 14 règles actives organisées par domaine.
 * Ordre indicatif (les règles sont indépendantes, l'ordre n'affecte que
 * l'ordre d'affichage des violations).
 */
export const RULES_REGISTRY: ValidationRule[] = [
  // ── Metadata (4 règles) ──
  ruleTitleRequired,
  ruleDatesCoherent,
  ruleDepositPositive,
  ruleSellerPresent,

  // ── Lots (3 règles) ──
  ruleLotsMinimum,
  ruleLotsPriceCoherence,
  ruleLotsDatesWithinSale,

  // ── Legal workflow (4 règles) ──
  ruleBailiffValidationBeforePublish,
  ruleBailiffAssigned,
  ruleNoConflictOfInterest,
  ruleSignaturePresent,

  // ── Data integrity (2 règles) ──
  ruleVersioningPresent,
  ruleVersioningChainContinuous,

  // ── Workflow state (3 règles) ──
  ruleEndedSaleHasPastEndDate,
  ruleActiveSaleStartedInPast,
  ruleDeletedNotPublic,
];
