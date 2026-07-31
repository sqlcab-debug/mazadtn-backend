/**
 * Règles de vérification d'intégrité données (Phase 2 — 2026-05-23)
 *
 * Vérifient l'intégrité du versioning, des hash chains et de l'audit trail.
 */
import { WorkflowViolation } from '../dto/workflow-violation.dto';
import { ValidationContext } from './index';
import { PHASE_3A_VERSIONING_CUTOFF, isLegacyBeforeCutoff } from './cutoffs';

/** sale_versions présent dès qu'une vente sort de draft. */
export function ruleVersioningPresent(
  sale: any,
  ctx: ValidationContext,
): WorkflowViolation[] {
  const status = String(sale.status || '').toLowerCase();
  const draftLike = ['draft', 'preparation'];
  if (draftLike.includes(status)) return [];
  const versions = ctx.saleVersions || [];
  if (versions.length === 0) {
    // Cutoff Phase 3A : avant le déploiement de VersioningService, aucune vente
    // n'avait de snapshot. Pas un bug runtime, juste de la dette historique.
    const isLegacy = isLegacyBeforeCutoff(sale, PHASE_3A_VERSIONING_CUTOFF);
    return [{
      code: 'INTEGRITY_NO_VERSIONS',
      severity: isLegacy ? 'info' : 'medium',
      category: 'data_integrity',
      title: isLegacy
        ? 'Vente legacy sans versions (pré-Phase 3A)'
        : 'Aucune version snapshot enregistrée',
      description: isLegacy
        ? `Vente créée avant le déploiement de VersioningService (Phase 3A). Pas de snapshot dans sale_versions — héritage normal.`
        : `Vente en "${status}" sans entrée dans sale_versions. Le versioning Phase 3A devrait être déclenché — historique d'intégrité absent.`,
      blocking: false,
    }];
  }
  return [];
}

/**
 * Chaîne de hash continue : chaque version_no doit avoir previous_hash =
 * current_hash de version N-1 (sauf v1 où previous_hash=null).
 *
 * Détection légère (sans recomputer le hash) — pour la vérification crypto
 * complète, on utilisera VersioningService.verifySaleChain().
 */
export function ruleVersioningChainContinuous(
  sale: any,
  ctx: ValidationContext,
): WorkflowViolation[] {
  const versions = ctx.saleVersions || [];
  if (versions.length === 0) return [];
  // Tri par version_no croissant
  const sorted = [...versions].sort((a, b) => (a.version_no || 0) - (b.version_no || 0));
  let prevHash: string | null = null;
  let prevNo = 0;
  for (const v of sorted) {
    const versionNo = v.version_no || 0;
    if (versionNo !== prevNo + 1) {
      return [{
        code: 'INTEGRITY_VERSION_GAP',
        severity: 'high',
        category: 'data_integrity',
        title: 'Discontinuité dans la chaîne de versions',
        description: `Saut détecté : version ${prevNo} suivi de ${versionNo} (attendu ${prevNo + 1}).`,
        evidence: { expectedVersionNo: prevNo + 1, actualVersionNo: versionNo },
        blocking: false,
      }];
    }
    if (v.previous_hash !== prevHash) {
      return [{
        code: 'INTEGRITY_HASH_CHAIN_BROKEN',
        severity: 'critical',
        category: 'data_integrity',
        title: 'Chaîne de hash cassée',
        description: `Version ${versionNo} : previous_hash stocké ne correspond pas au current_hash de version ${prevNo}.`,
        evidence: {
          versionNo,
          expectedPreviousHash: prevHash,
          actualPreviousHash: v.previous_hash,
        },
        blocking: true,
        autoFixable: false,
      }];
    }
    prevHash = v.current_hash;
    prevNo = versionNo;
  }
  return [];
}
