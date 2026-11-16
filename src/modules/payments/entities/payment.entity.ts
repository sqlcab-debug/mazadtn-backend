import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type PaymentStatus = 'pending' | 'paid' | 'overdue' | 'cancelled';
export type DeliveryStatus = 'awaiting_pickup' | 'delivered';

@Entity({ name: 'payments', schema: 'mazadtn' })
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'lot_id' })
  lotId: string;

  @Column({ name: 'lot_number', nullable: true })
  lotNumber: string;

  @Column({ name: 'lot_title', nullable: true, type: 'text' })
  lotTitle: string;

  @Index()
  @Column({ name: 'winner_user_id', nullable: true })
  winnerUserId: string;

  @Column({ name: 'winner_name', nullable: true })
  winnerName: string;

  @Column({ name: 'winner_email', nullable: true })
  winnerEmail: string;

  @Column({ name: 'adjudication_price', type: 'decimal', precision: 12, scale: 3, default: 0 })
  adjudicationPrice: number;

  @Column({ name: 'commission_percent', type: 'decimal', precision: 5, scale: 2, default: 0 })
  commissionPercent: number;

  @Column({ name: 'commission_amount', type: 'decimal', precision: 12, scale: 3, default: 0 })
  commissionAmount: number;

  @Column({ name: 'vat_amount', type: 'decimal', precision: 12, scale: 3, default: 0 })
  vatAmount: number;

  @Column({ name: 'total_amount', type: 'decimal', precision: 12, scale: 3, default: 0 })
  totalAmount: number;

  @Index()
  @Column({ type: 'varchar', length: 50, default: 'pending' })
  status: PaymentStatus;

  @Column({ name: 'payment_method', nullable: true })
  paymentMethod: string;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date;

  @Column({ name: 'payment_deadline', type: 'timestamptz', nullable: true })
  paymentDeadline: Date;

  @Column({ name: 'invoice_number', nullable: true, unique: true })
  invoiceNumber: string;

  // Facture acheteur GROUPÉE : numéro unique (AP-AAAA-NNNNN) partagé par tous les lots
  // d'un même acheteur réglés ensemble. NULL tant que non facturé/acquitté en groupe.
  @Column({ name: 'buyer_invoice_number', type: 'varchar', length: 32, nullable: true })
  buyerInvoiceNumber: string | null;

  @Column({ name: 'relance_count', default: 0 })
  relanceCount: number;

  @Column({ name: 'last_relance_at', type: 'timestamptz', nullable: true })
  lastRelanceAt: Date;

  @Column({ nullable: true, type: 'text' })
  notes: string;

  // ── Code de retrait + livraison (feature « remise du lot ») ──
  // Code secret remis à l'acheteur au paiement, présenté au vendeur à la remise.
  @Column({ name: 'pickup_code', type: 'varchar', length: 12, nullable: true })
  pickupCode: string | null;

  @Column({ name: 'pickup_code_at', type: 'timestamptz', nullable: true })
  pickupCodeAt: Date | null;

  // null (pas encore payé) | 'awaiting_pickup' (payé, à remettre) | 'delivered' (remis)
  @Column({ name: 'delivery_status', type: 'varchar', length: 30, nullable: true })
  deliveryStatus: DeliveryStatus | null;

  @Column({ name: 'delivered_at', type: 'timestamptz', nullable: true })
  deliveredAt: Date | null;

  @Column({ name: 'delivered_by', type: 'varchar', nullable: true })
  deliveredBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
