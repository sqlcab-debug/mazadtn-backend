import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';

/**
 * F1.2D — Alerte de fraude (détection en mode ALERTE + ANALYSE).
 *
 * 100 % ADDITIF : nouvelle table `mazadtn.fraud_alerts`. Aucune FK dure vers le
 * métier (user/sale/lot/bid/payment stockés en uuid simples) → ne contraint
 * jamais les tables existantes. Une alerte ne déclenche AUCUNE action automatique.
 */
@Entity({ name: 'fraud_alerts', schema: 'mazadtn' })
@Index('idx_fraud_alerts_status', ['status'])
@Index('idx_fraud_alerts_severity', ['severity'])
@Index('idx_fraud_alerts_type', ['alertType'])
@Index('idx_fraud_alerts_user', ['userId'])
export class FraudAlert extends AppBaseEntity {
  @Column({ name: 'alert_type', type: 'varchar', length: 40 })
  alertType: string;

  @Column({ name: 'severity', type: 'varchar', length: 20, default: 'medium' })
  severity: string;

  @Column({ name: 'status', type: 'varchar', length: 20, default: 'open' })
  status: string;

  // ── Entités liées (uuid simples, jamais de FK dure) ──
  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ name: 'seller_id', type: 'uuid', nullable: true })
  sellerId: string | null;

  @Column({ name: 'buyer_id', type: 'uuid', nullable: true })
  buyerId: string | null;

  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId: string | null;

  @Column({ name: 'lot_id', type: 'uuid', nullable: true })
  lotId: string | null;

  @Column({ name: 'bid_id', type: 'uuid', nullable: true })
  bidId: string | null;

  @Column({ name: 'payment_id', type: 'uuid', nullable: true })
  paymentId: string | null;

  @Column({ name: 'title', type: 'varchar', length: 200 })
  title: string;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  /** Preuves brutes (compteurs, échantillons d'ids, fenêtres temporelles…). */
  @Column({ name: 'evidence_json', type: 'jsonb', nullable: true })
  evidenceJson: Record<string, any> | null;

  /** Clé d'idempotence du moteur de détection (évite les doublons d'alertes). */
  @Column({ name: 'dedupe_key', type: 'varchar', length: 200, nullable: true })
  dedupeKey: string | null;

  /** Origine : 'engine' (auto-détecté) ou 'manual'. */
  @Column({ name: 'source', type: 'varchar', length: 20, default: 'engine' })
  source: string;

  @Column({ name: 'assigned_to', type: 'uuid', nullable: true })
  assignedTo: string | null;

  @Column({ name: 'assigned_to_name', type: 'varchar', length: 150, nullable: true })
  assignedToName: string | null;

  @Column({ name: 'resolved_by', type: 'uuid', nullable: true })
  resolvedBy: string | null;

  @Column({ name: 'resolved_by_name', type: 'varchar', length: 150, nullable: true })
  resolvedByName: string | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;
}
