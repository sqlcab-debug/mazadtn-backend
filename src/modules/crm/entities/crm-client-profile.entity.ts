import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';
import {
  CrmProfileType,
  CrmCustomerStatus,
  CrmRiskLevel,
} from '../enums/crm.enums';

/**
 * CRM Admin MVP — profil client.
 *
 * 100 % ADDITIF : nouvelle table `mazadtn.crm_client_profiles`. AUCUNE FK vers
 * les tables métier (users/sales/lots/bids/payments restent en `user_id` UUID
 * simple, sans contrainte) → module totalement découplé, lecture seule sur
 * l'existant. Ne touche à aucun workflow (enchères/paiement/publication/huissier).
 */
@Entity({ name: 'crm_client_profiles', schema: 'mazadtn' })
@Index('idx_crm_profiles_user', ['userId'])
@Index('idx_crm_profiles_status', ['customerStatus'])
@Index('idx_crm_profiles_risk', ['riskLevel'])
@Index('idx_crm_profiles_loyalty', ['loyaltyScore'])
@Index('idx_crm_profiles_trust', ['trustScore'])
@Index('idx_crm_profiles_last_activity', ['lastActivityAt'])
@Index('idx_crm_profiles_created', ['createdAt'])
export class CrmClientProfile extends AppBaseEntity {
  /** Utilisateur métier rattaché (mazadtn.users.id). UUID simple, sans FK. */
  @Column({ name: 'user_id', type: 'uuid', unique: true })
  userId: string;

  @Column({ name: 'profile_type', type: 'varchar', length: 10, default: CrmProfileType.BUYER })
  profileType: CrmProfileType;

  /** Référence CRM lisible et unique (ex. CRM-4F2A9C1B). */
  @Column({ name: 'crm_reference', type: 'varchar', length: 40, unique: true })
  crmReference: string;

  @Column({ name: 'customer_status', type: 'varchar', length: 20, default: CrmCustomerStatus.PROSPECT })
  customerStatus: CrmCustomerStatus;

  /** true → statut fixé manuellement par un admin → la synchro ne l'écrase pas. */
  @Column({ name: 'status_manual', type: 'boolean', default: false })
  statusManual: boolean;

  @Column({ name: 'risk_level', type: 'varchar', length: 8, default: CrmRiskLevel.LOW })
  riskLevel: CrmRiskLevel;

  @Column({ name: 'loyalty_score', type: 'integer', default: 0 })
  loyaltyScore: number;

  @Column({ name: 'trust_score', type: 'integer', default: 0 })
  trustScore: number;

  @Column({ name: 'total_purchases', type: 'numeric', precision: 18, scale: 3, default: 0 })
  totalPurchases: string;

  @Column({ name: 'total_sales', type: 'numeric', precision: 18, scale: 3, default: 0 })
  totalSales: string;

  @Column({ name: 'total_bids', type: 'integer', default: 0 })
  totalBids: number;

  @Column({ name: 'total_won_lots', type: 'integer', default: 0 })
  totalWonLots: number;

  @Column({ name: 'total_spent', type: 'numeric', precision: 18, scale: 3, default: 0 })
  totalSpent: string;

  @Column({ name: 'total_revenue_generated', type: 'numeric', precision: 18, scale: 3, default: 0 })
  totalRevenueGenerated: string;

  @Column({ name: 'late_payments_count', type: 'integer', default: 0 })
  latePaymentsCount: number;

  @Column({ name: 'disputes_count', type: 'integer', default: 0 })
  disputesCount: number;

  @Column({ name: 'notes_admin', type: 'text', nullable: true })
  notesAdmin: string | null;

  @Column({ name: 'tags', type: 'jsonb', nullable: true })
  tags: string[] | null;

  @Column({ name: 'is_blacklisted', type: 'boolean', default: false })
  isBlacklisted: boolean;

  @Column({ name: 'blacklist_reason', type: 'text', nullable: true })
  blacklistReason: string | null;

  @Column({ name: 'last_activity_at', type: 'timestamptz', nullable: true })
  lastActivityAt: Date | null;
}
