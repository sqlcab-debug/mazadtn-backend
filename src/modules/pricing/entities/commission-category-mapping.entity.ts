import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Sprint A.2 — Mapping DÉTERMINISTE catégorie (UUID) → règle de commission (INT).
 *
 * Source unique de résolution du moteur V2 : AUCUN matching textuel, AUCUNE
 * traduction, AUCUN "premier mot". Une catégorie = une règle.
 * Le moteur résout `lot.category_id` → cette table → `pricing_rule_id`.
 * Si aucune entrée (ni pour la catégorie, ni pour un parent) → erreur métier
 * (pas de fallback silencieux).
 *
 * Peuplée UNIQUEMENT par import validé humainement (commission-mapping-import.ts).
 */
@Entity({ name: 'commission_category_mapping', schema: 'mazadtn' })
@Index(['categoryId'], { unique: true })
export class CommissionCategoryMapping {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'category_id', type: 'uuid' })
  categoryId: string;

  @Column({ name: 'pricing_rule_id', type: 'int' })
  pricingRuleId: number;

  @Column({ name: 'created_by', type: 'varchar', length: 120, nullable: true })
  createdBy: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
