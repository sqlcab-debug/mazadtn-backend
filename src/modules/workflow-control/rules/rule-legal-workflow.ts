/**
 * Règles de validation workflow juridique (Phase 2 — 2026-05-23)
 *
 * Vérifient que le workflow huissier est respecté : assignment, signatures,
 * absence de conflit d'intérêt, validation avant publication.
 */
import { WorkflowViolation } from '../dto/workflow-violation.dto';
import { ValidationContext } from './index';
import {
  PHASE_5B_SIGNATURES_CUTOFF,
  LEGAL_WORKFLOW_CUTOFF,
  isLegacyBeforeCutoff,
} from './cutoffs';
import { BAILIFF_ROLE_ALIASES } from '../../../common/auth/role-aliases';

// P0-16 : source unique de vérité (alias huissier centralisés)
const BAILIFF_ROLES: string[] = [...BAILIFF_ROLE_ALIASES];

/** Toute vente publiée doit avoir une legal_review.status='published'. */
export function ruleBailiffValidationBeforePublish(
  sale: any,
  ctx: ValidationContext,
): WorkflowViolation[] {
  const status = String(sale.status || '').toLowerCase();
  const publishedStatuses = ['published', 'active', 'upcoming', 'sold', 'unsold', 'closed', 'ended'];
  if (!publishedStatuses.includes(status)) return [];
  const review = ctx.legalReview;
  if (!review) {
    // Cutoff workflow juridique : avant la généralisation du workflow huissier,
    // ces ventes étaient publiées sans legal_review. Downgrade en medium.
    const isLegacy = isLegacyBeforeCutoff(sale, LEGAL_WORKFLOW_CUTOFF);
    return [{
      code: 'LEGAL_NO_REVIEW_FOR_PUBLISHED',
      severity: isLegacy ? 'medium' : 'critical',
      category: 'legal',
      title: isLegacy
        ? 'Vente legacy publiée sans révision juridique'
        : 'Vente publiée sans révision juridique',
      description: isLegacy
        ? `Vente créée avant la généralisation du workflow huissier. Publiée en "${status}" sans legal_review — dette historique, pas un bypass.`
        : `La vente est en "${status}" mais ne possède aucune entrée legal_reviews. Le workflow huissier a été contourné.`,
      blocking: !isLegacy,
      autoFixable: false,
    }];
  }
  if (String(review.status || '').toLowerCase() !== 'published') {
    return [{
      code: 'LEGAL_REVIEW_NOT_PUBLISHED',
      severity: 'high',
      category: 'legal',
      title: 'Vente publique avec révision juridique non finalisée',
      description: `Vente status="${status}" mais legal_review.status="${review.status}". Workflow incohérent.`,
      evidence: { saleStatus: status, reviewStatus: review.status },
      blocking: false,
    }];
  }
  return [];
}

/** Huissier assigné dès que la vente entre en legal_review. */
export function ruleBailiffAssigned(
  sale: any,
  ctx: ValidationContext,
): WorkflowViolation[] {
  const status = String(sale.status || '').toLowerCase();
  if (status !== 'legal_review') return [];
  const review = ctx.legalReview;
  if (!review || !review.bailiff_id) {
    return [{
      code: 'LEGAL_NO_BAILIFF_ASSIGNED',
      severity: 'high',
      category: 'legal',
      title: 'Vente en legal_review sans huissier assigné',
      description: 'Le statut legal_review implique qu\'un huissier doit examiner — aucun bailiff_id présent.',
      blocking: false,
    }];
  }
  return [];
}

/** Conflit d'intérêt : huissier créateur ≠ huissier validateur (QW5). */
export function ruleNoConflictOfInterest(
  sale: any,
  ctx: ValidationContext,
): WorkflowViolation[] {
  const createdBy = sale.created_by || sale.createdBy;
  const createdByRole = String(sale.created_by_role || sale.createdByRole || '').toLowerCase();
  const review = ctx.legalReview;
  if (!review || !review.bailiff_id || !createdBy) return [];
  if (BAILIFF_ROLES.includes(createdByRole) && review.bailiff_id === createdBy) {
    return [{
      code: 'LEGAL_BAILIFF_SELF_VALIDATION',
      severity: 'critical',
      category: 'legal',
      title: 'Conflit d\'intérêt — huissier valide sa propre vente',
      description: `L'huissier ${createdBy.slice(0, 8)}... est à la fois créateur de la vente ET validateur juridique. Violation séparation des pouvoirs.`,
      evidence: { creatorId: createdBy, creatorRole: createdByRole, bailiffId: review.bailiff_id },
      blocking: true,
      autoFixable: false,
    }];
  }
  return [];
}

/** Signature Ed25519 (Phase 5B) présente pour chaque vente publiée. */
export function ruleSignaturePresent(
  sale: any,
  ctx: ValidationContext,
): WorkflowViolation[] {
  const status = String(sale.status || '').toLowerCase();
  const publishedStatuses = ['published', 'active', 'upcoming', 'sold', 'unsold', 'closed'];
  if (!publishedStatuses.includes(status)) return [];
  const sigs = ctx.legalSignatures || [];
  const hasSupervisorPublishSig = sigs.some(
    (s) => String(s.resource_type || '').toLowerCase() === 'sale_publication',
  );
  if (!hasSupervisorPublishSig) {
    // Cutoff Phase 5B : avant le déploiement des signatures Ed25519,
    // aucune vente n'était signée. Pas une faille de sécurité, juste de l'héritage.
    const isLegacy = isLegacyBeforeCutoff(sale, PHASE_5B_SIGNATURES_CUTOFF);
    return [{
      code: 'LEGAL_NO_SUPERVISOR_PUBLISH_SIGNATURE',
      severity: isLegacy ? 'info' : 'high',
      category: 'legal',
      title: isLegacy
        ? 'Vente legacy non signée (pré-Phase 5B)'
        : 'Pas de signature Ed25519 de publication',
      description: isLegacy
        ? `Vente publiée avant le déploiement des signatures Ed25519 (Phase 5B). Pas de signature cryptographique attendue — héritage normal.`
        : `Vente en "${status}" sans signature sale_publication dans legal_signatures. Preuve juridique manquante.`,
      blocking: false,
    }];
  }
  return [];
}
