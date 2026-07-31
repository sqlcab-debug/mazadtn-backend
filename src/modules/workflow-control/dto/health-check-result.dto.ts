/**
 * HealthCheckResult DTO (scaffold Process Check — 2026-05-23)
 */
import { WorkflowViolation } from './workflow-violation.dto';

/**
 * Score de santé global d'une vente.
 *  - healthy  : 0 violation critical/high
 *  - warning  : 1+ medium ou 1+ high non-blocking
 *  - critical : 1+ critical OU 2+ high blocking
 */
export type HealthLevel = 'healthy' | 'warning' | 'critical';

/**
 * Résultat de health-check pour une vente.
 */
export interface SaleHealthCheckResult {
  saleId: string;
  saleReference?: string | null;
  saleTitle?: string | null;
  saleStatus: string;
  /** Date de création (ISO) — utile pour distinguer legacy vs récent */
  saleCreatedAt?: string | null;
  /** Score global (0-100, 100 = parfaitement sain) */
  score: number;
  /** Niveau dérivé du score + sévérités */
  level: HealthLevel;
  /** Violations détectées */
  violations: WorkflowViolation[];
  /** Nombre par sévérité (résumé) */
  summary: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    info: number;
  };
  /** Horodatage du check */
  checkedAt: string;
  /** Durée d'exécution du check en ms (utile pour perf monitoring) */
  durationMs?: number;
}

/**
 * Rapport agrégé d'un scan complet (toutes les ventes).
 */
export interface WorkflowScanReport {
  scanId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  totalSalesScanned: number;
  /** Compte par niveau */
  byLevel: {
    healthy: number;
    warning: number;
    critical: number;
  };
  /** Top codes de violation les plus fréquents (top 10) */
  topViolationCodes: { code: string; count: number }[];
  /** Résultats détaillés (paginables — peut être limité dans la réponse) */
  results: SaleHealthCheckResult[];
}
