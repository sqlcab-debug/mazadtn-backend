import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * SellerReview — notation d'un vendeur par un acheteur après commande terminée.
 *
 * Contrainte : un acheteur ne peut noter qu'une fois par lot (UNIQUE lot_id + buyer_user_id).
 */
@Entity({ name: 'seller_reviews', schema: 'mazadtn' })
@Index('uq_seller_review_lot_buyer', ['lotId', 'buyerUserId'], { unique: true })
export class SellerReview {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** ID du vendeur noté (sellers.id) */
  @Index()
  @Column({ type: 'uuid', name: 'seller_id' })
  sellerId: string;

  /** ID utilisateur de l'acheteur notant */
  @Index()
  @Column({ type: 'uuid', name: 'buyer_user_id' })
  buyerUserId: string;

  /** Lot remporté qui donne le droit de noter */
  @Index()
  @Column({ type: 'uuid', name: 'lot_id' })
  lotId: string;

  /** Paiement associé (payments.id) */
  @Column({ type: 'uuid', name: 'payment_id', nullable: true })
  paymentId?: string | null;

  // ── Notes (1-5) ─────────────────────────────────────────────────────────────

  /** Note globale calculée = arrondi(moyenne des 4 critères) */
  @Column({ type: 'smallint', name: 'rating_overall' })
  ratingOverall: number;

  /** Conformité du lot à la description */
  @Column({ type: 'smallint', name: 'rating_description' })
  ratingDescription: number;

  /** Qualité de communication du vendeur */
  @Column({ type: 'smallint', name: 'rating_communication' })
  ratingCommunication: number;

  /** Rapidité de remise / livraison */
  @Column({ type: 'smallint', name: 'rating_delivery' })
  ratingDelivery: number;

  /** Sérieux général du vendeur */
  @Column({ type: 'smallint', name: 'rating_reliability' })
  ratingReliability: number;

  /** Commentaire libre optionnel */
  @Column({ type: 'text', nullable: true })
  comment?: string | null;

  /** Visible publiquement (un admin peut masquer un avis abusif) */
  @Column({ type: 'boolean', name: 'is_visible', default: true })
  isVisible: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
