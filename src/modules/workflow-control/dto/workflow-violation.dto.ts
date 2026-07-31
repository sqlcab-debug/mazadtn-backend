/**
 * WorkflowViolation DTOs (scaffold Process Check — 2026-05-23)
 *
 * Types pour décrire une anomalie/violation détectée par le moteur de
 * validation ou le health-check engine.
 *
 * STATUS : SCAFFOLD — types et severity définis, règles à brancher après
 * validation de l'audit Phase 0 par le user.
 */

/**
 * Sévérité d'une violation. Détermine l'affichage côté Control Center.
 *  - critical : action requise immédiate (publication illégale, bypass, etc.)
 *  - high     : risque important non bloquant
 *  - medium   : à corriger sous quelques jours
 *  - low      : recommandation / hygiène
 *  - info     : note pour traçabilité
 */
export type ViolationSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

/**
 * Catégorie métier de la violation.
 */
export type ViolationCategory =
  | 'workflow'        // transition invalide, état incohérent
  | 'metadata'        // champs obligatoires manquants (titre, dates, etc.)
  | 'lots'            // problèmes liés aux lots (manquants, prix incohérents)
  | 'legal'           // workflow juridique (huissier non assigné, etc.)
  | 'security'        // permissions / RBAC / immutabilité
  | 'data_integrity'  // hash chain cassé, ref orpheline, etc.
  | 'compliance'      // ISO 27001 / audit trail incomplet
  | 'performance';    // alerte perf (peu probable mais réservé)

/**
 * Code stable identifiant la règle qui a déclenché la violation.
 * Format : DOMAIN_RULE (ex. "WORKFLOW_NO_BAILIFF", "METADATA_TITLE_EMPTY").
 */
export type ViolationCode = string;

/**
 * Une violation détectée sur une vente précise.
 */
export interface WorkflowViolation {
  /** Code rule stable (utile pour i18n + filtering) */
  code: ViolationCode;
  /** Sévérité */
  severity: ViolationSeverity;
  /** Catégorie domain */
  category: ViolationCategory;
  /** Titre humain de la violation */
  title: string;
  /** Description détaillée + remédiation suggérée */
  description?: string;
  /** Données supplémentaires (e.g. expected vs actual, ids référencés) */
  evidence?: Record<string, any>;
  /** True si la violation est bloquante pour la publication */
  blocking?: boolean;
  /** Auto-fixable par un admin (action UI possible) ? */
  autoFixable?: boolean;
}
