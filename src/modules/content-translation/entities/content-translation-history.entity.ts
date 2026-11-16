import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * PHASE 8B-1 — Journal des éditions de traductions de CONTENU (lots & ventes).
 *
 * Table ADDITIVE, sans FK dure (comme les autres journaux d'audit du projet),
 * qui trace chaque modification d'une variante `*_ar`/`*_en` :
 *   { entité, id, langue, champ, ancienne valeur, nouvelle valeur, auteur, date,
 *     statut de publication du lot/vente au moment de l'édition }.
 *
 * N'altère EN RIEN `lot_versions` / `sale_versions` ni leurs triggers/hachages.
 * L'écriture est couplée ATOMIQUEMENT à une entrée miroir `activity_logs`
 * (voir ContentTranslationHistoryService.record) : même transaction, tout ou rien.
 */
@Entity({ name: 'content_translation_history', schema: 'mazadtn' })
@Index('idx_cth_entity', ['entityType', 'entityId'])
@Index('idx_cth_locale_field', ['entityType', 'locale', 'field'])
export class ContentTranslationHistory {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** 'lot' | 'sale' */
  @Column({ name: 'entity_type', type: 'varchar', length: 10 })
  entityType!: string;

  @Column({ name: 'entity_id', type: 'uuid' })
  entityId!: string;

  /** 'ar' | 'en' — jamais 'fr' (le FR est l'original canonique). */
  @Column({ type: 'varchar', length: 5 })
  locale!: string;

  /** 'title' | 'description' */
  @Column({ type: 'varchar', length: 40 })
  field!: string;

  @Column({ name: 'old_value', type: 'text', nullable: true })
  oldValue?: string | null;

  @Column({ name: 'new_value', type: 'text', nullable: true })
  newValue?: string | null;

  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId?: string | null;

  @Column({ name: 'actor_role', type: 'varchar', length: 30, nullable: true })
  actorRole?: string | null;

  @Column({ name: 'actor_email', type: 'varchar', length: 180, nullable: true })
  actorEmail?: string | null;

  /** Statut du lot/vente au moment de l'édition (draft/active/...). */
  @Column({ name: 'publication_status', type: 'varchar', length: 20, nullable: true })
  publicationStatus?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
