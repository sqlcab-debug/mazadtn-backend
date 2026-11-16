import { Column, CreateDateColumn, DeleteDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'sales', schema: 'mazadtn' })
export class Sale {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'varchar', length: 220, unique: true })
  slug: string;

  @Column({ type: 'text', nullable: true })
  description?: string | null;

  // ── PHASE 8B-1 : variantes multilingues ADDITIVES (présentationnelles).
  // `title`/`description` restent le CONTENU CANONIQUE (FR). Nullable → fallback
  // COALESCE(title_ar, title). JAMAIS ajoutées à buildSaleSnapshot ni à aucun
  // snapshot signé/haché (sale_versions reste inchangé). ──
  @Column({ type: 'varchar', length: 200, name: 'title_ar', nullable: true })
  titleAr?: string | null;

  @Column({ type: 'varchar', length: 200, name: 'title_en', nullable: true })
  titleEn?: string | null;

  @Column({ type: 'text', name: 'description_ar', nullable: true })
  descriptionAr?: string | null;

  @Column({ type: 'text', name: 'description_en', nullable: true })
  descriptionEn?: string | null;

  @Column({ type: 'varchar', length: 180, name: 'seller_name', nullable: true })
  sellerName?: string | null;

  // Vendeur rattaché à la vente (sellers.id) — renseigné quand un superviseur/admin
  // crée la vente POUR un vendeur choisi. Permet aux lots d'hériter du vendeur par défaut.
  @Column({ type: 'uuid', name: 'seller_id', nullable: true })
  sellerId?: string | null;

  // Override de commission au niveau VENTE (admin/superviseur) : si activé, le taux
  // `commissionOverridePercent` est appliqué/gelé sur TOUS les lots de la vente à la
  // publication (au lieu du taux par catégorie de chaque lot).
  @Column({ type: 'boolean', name: 'commission_override_enabled', default: false })
  commissionOverrideEnabled: boolean;

  @Column({ type: 'numeric', precision: 6, scale: 3, name: 'commission_override_percent', nullable: true })
  commissionOverridePercent?: string | null;

  @Column({ type: 'varchar', length: 30, default: 'draft' })
  status: string;

  @Column({ type: 'timestamp', name: 'starts_at', nullable: true })
  startsAt?: Date | null;

  @Column({ type: 'timestamp', name: 'ends_at', nullable: true })
  endsAt?: Date | null;

  @Column({ type: 'numeric', precision: 18, scale: 3, name: 'deposit_amount', nullable: true })
  depositAmount?: string | null;

  // caution_enabled est géré via raw SQL uniquement (SaleRegistrationsService)
  // Ne pas mettre en colonne TypeORM pour éviter les erreurs de génération de requêtes
  // si la colonne n'existe pas encore en base (migrations progressives).

  @Column({ type: 'boolean', name: 'is_featured', default: false })
  isFeatured: boolean;

  /** Type de vente : 'standard' ou 'flash' (max 2 heures) */
  @Column({ type: 'varchar', length: 30, name: 'sale_type', default: 'standard' })
  saleType: string;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy?: string | null;

  /**
   * QW4 (sprint hardening 2026-05-22) : rôle du créateur au moment de la
   * création — pour distinguer Flow A (sale créée par vendeur/admin/supervisor)
   * de Flow B (sale créée directement par huissier). Utilisé pour bloquer
   * les conflits d'intérêt (QW5) et pour l'audit ISO 27001.
   */
  @Column({ type: 'varchar', length: 30, name: 'created_by_role', nullable: true })
  createdByRole?: string | null;

  /**
   * Huissier explicitement assigné à la révision juridique de cette vente.
   * Peuplé par LegalService.assignBailiff. Utilisé par BailiffGuard.
   */
  @Column({ type: 'uuid', name: 'assigned_bailiff_id', nullable: true })
  assignedBailiffId?: string | null;

  /**
   * Cabinet d'huissier propriétaire de la vente (optionnel, mutualisation
   * équipe). Utilisé par BailiffGuard pour autoriser l'accès aux membres
   * du même bureau.
   */
  @Column({ type: 'uuid', name: 'bailiff_office_id', nullable: true })
  bailiffOfficeId?: string | null;

  @CreateDateColumn({ type: 'timestamp', name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamp', name: 'updated_at' })
  updatedAt: Date;

  /**
   * PHASE 3E (sprint hardening 2026-05-22) : soft delete via DeleteDateColumn.
   * TypeORM filtre automatiquement les lignes soft-deleted dans tous les
   * find/findOne (sauf si on passe withDeleted: true). softRemove() update
   * deleted_at au lieu de DELETE physique.
   *
   * P9-FIX (2026-05-25) : correction de l'incohérence I04 (audit 2026-05-25).
   * AVANT : @Column simple → TypeORM n'activait pas le filtre automatique
   *         soft-delete → les ventes supprimées restaient visibles dans find().
   * APRÈS : @DeleteDateColumn → TypeORM ajoute automatiquement WHERE deleted_at
   *         IS NULL sur tous les find() (sauf withDeleted: true).
   *
   * Trace juridique : qui a supprimé (deleted_by) et pourquoi (deleted_reason).
   */
  @DeleteDateColumn({ type: 'timestamptz', name: 'deleted_at' })
  deletedAt?: Date | null;

  @Column({ type: 'uuid', name: 'deleted_by', nullable: true })
  deletedBy?: string | null;

  @Column({ type: 'text', name: 'deleted_reason', nullable: true })
  deletedReason?: string | null;
}