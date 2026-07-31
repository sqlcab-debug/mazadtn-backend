import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * PALIER 3.0.3 — Snapshot financier PAR LOT, figé à la PUBLICATION (V2-aware).
 *
 * Source de vérité UNIQUE du taux de commission d'un lot à la clôture : le settlement
 * lit EXCLUSIVEMENT ce snapshot (jamais le résolveur live). Une modification ultérieure
 * du barème n'affecte JAMAIS un lot déjà figé.
 *
 * Clé = lot_id (UUID, aligné sur lots.id — la table legacy `lot_pricing_snapshots` est en
 * INT et donc inutilisable pour les lots UUID actuels). IMMUABLE après création.
 */
@Entity({ name: 'lot_financial_snapshots', schema: 'mazadtn' })
@Index(['lotId'], { unique: true })
export class LotFinancialSnapshot {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** UUID du lot (aligné sur lots.id). Unique → 1 snapshot par lot. */
  @Column({ name: 'lot_id', type: 'varchar', length: 64 })
  lotId: string;

  @Column({ name: 'sale_id', type: 'varchar', length: 64, nullable: true })
  saleId: string | null;

  @Column({ name: 'seller_id', type: 'varchar', length: 64, nullable: true })
  sellerId: string | null;

  /** Catégorie résolue (UUID réel). */
  @Column({ name: 'category_uuid', type: 'uuid', nullable: true })
  categoryUuid: string | null;

  /** Règle de pricing appliquée (pricing_rules.id INT). */
  @Column({ name: 'pricing_rule_id', type: 'int', nullable: true })
  pricingRuleId: number | null;

  /** EXACT | PARENT | GLOBAL (type de résolution figé). */
  @Column({ name: 'resolution_type', type: 'varchar', length: 24, nullable: true })
  resolutionType: string | null;

  /** Taux VENDEUR figé (fraction : 0.05 = 5 %). NOT NULL. */
  @Column({ name: 'seller_rate', type: 'decimal', precision: 6, scale: 4 })
  sellerRate: number;

  /** Taux ACHETEUR figé (0 — modèle courtier). NOT NULL. */
  @Column({ name: 'buyer_rate', type: 'decimal', precision: 6, scale: 4, default: 0 })
  buyerRate: number;

  /** Moteur ayant figé (ex. 'V2'). NOT NULL. */
  @Column({ name: 'engine_version', type: 'varchar', length: 16 })
  engineVersion: string;

  /** Version de la règle au moment du gel (pricing_rules.updated_at ISO). */
  @Column({ name: 'rule_version', type: 'varchar', length: 40, nullable: true })
  ruleVersion: string | null;

  @Column({ name: 'currency', type: 'varchar', length: 8, default: 'TND' })
  currency: string;

  @Column({ name: 'frozen_by', type: 'varchar', length: 100, nullable: true })
  frozenBy: string | null;

  /** Date de gel. NOT NULL. */
  @CreateDateColumn({ name: 'frozen_at' })
  frozenAt: Date;
}
