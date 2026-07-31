/**
 * WorkflowValidationEngineService (scaffold Process Check — 2026-05-23)
 *
 * Moteur d'exécution des règles de validation workflow. Prend une vente +
 * contexte chargé, applique toutes les règles du registry, agrège les
 * violations.
 *
 * STATUS : SCAFFOLD — méthodes définies, logique à implémenter après
 * Phase 0 audit validé. Pour l'instant `validate()` retourne tableau vide,
 * ce qui rend le moteur inopérant mais sans risque d'effet de bord.
 */
import { Injectable, Logger } from '@nestjs/common';
import { WorkflowViolation } from '../dto/workflow-violation.dto';
import { RULES_REGISTRY, ValidationContext } from '../rules';

@Injectable()
export class WorkflowValidationEngineService {
  private readonly logger = new Logger(WorkflowValidationEngineService.name);

  /**
   * Applique toutes les règles du registry à une vente.
   *
   * @param sale  Objet vente (row Postgres ou entity TypeORM)
   * @param ctx   Contexte pré-chargé (lots, signatures, etc.) — évite N+1
   * @returns     Tableau des violations détectées (vide si vente saine)
   */
  validate(sale: any, ctx: ValidationContext): WorkflowViolation[] {
    if (!sale) return [];
    const violations: WorkflowViolation[] = [];
    for (const rule of RULES_REGISTRY) {
      try {
        const result = rule(sale, ctx);
        if (Array.isArray(result) && result.length > 0) {
          violations.push(...result);
        }
      } catch (err: any) {
        // Une règle qui plante ne doit pas casser le scan. On log et on continue.
        this.logger.warn(
          `[validation] règle ${rule.name || '<anonymous>'} a planté pour sale=${sale.id}: ${err?.message}`,
        );
      }
    }
    return violations;
  }

  /**
   * Compte de règles actives — utile pour les rapports.
   */
  ruleCount(): number {
    return RULES_REGISTRY.length;
  }
}
