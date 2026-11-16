import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';
import { CreatifyJobStatus } from '../enums/creatify-status.enum';

/**
 * Job de génération vidéo marketing IA (Creatify). ARABIC_ONLY.
 * Table gérée par migration idempotente (voir creatify.ddl.ts) — PAS de synchronize en prod.
 */
@Entity({ name: 'creatify_video_jobs', schema: 'mazadtn' })
export class CreatifyVideoJob extends AppBaseEntity {
  @Column({ type: 'varchar', length: 24, default: 'creatify' })
  provider: string;

  @Index()
  @Column({ type: 'uuid', name: 'sale_id', nullable: true })
  saleId?: string | null;

  @Index()
  @Column({ type: 'uuid', name: 'lot_id', nullable: true })
  lotId?: string | null;

  @Column({ type: 'varchar', length: 80, name: 'creatify_link_id', nullable: true })
  creatifyLinkId?: string | null;

  @Column({ type: 'varchar', length: 80, name: 'creatify_job_id', nullable: true })
  creatifyJobId?: string | null;

  @Column({ type: 'text', name: 'source_url' })
  sourceUrl: string;

  @Column({ type: 'varchar', length: 16, default: CreatifyJobStatus.PENDING })
  status: CreatifyJobStatus;

  @Column({ type: 'varchar', length: 24, name: 'provider_status', nullable: true })
  providerStatus?: string | null;

  @Column({ type: 'numeric', precision: 5, scale: 4, default: 0 })
  progress: number;

  @Column({ type: 'text', name: 'video_url', nullable: true })
  videoUrl?: string | null;

  @Column({ type: 'text', name: 'preview_url', nullable: true })
  previewUrl?: string | null;

  @Column({ type: 'text', name: 'editor_url', nullable: true })
  editorUrl?: string | null;

  @Column({ type: 'text', name: 'failed_reason', nullable: true })
  failedReason?: string | null;

  @Column({ type: 'numeric', precision: 12, scale: 2, name: 'credits_used', nullable: true })
  creditsUsed?: number | null;

  // Verrou langue : toujours 'ar' côté MazadTN (non configurable UI).
  @Column({ type: 'varchar', length: 8, default: 'ar' })
  language: string;

  // Locale provider RÉELLEMENT supportée (jamais 'ar-TN' sans confirmation Creatify).
  @Column({ type: 'varchar', length: 16, nullable: true })
  locale?: string | null;

  @Column({ type: 'text', name: 'script_arabic' })
  scriptArabic: string;

  @Column({ type: 'varchar', length: 80, name: 'voice_id', nullable: true })
  voiceId?: string | null;

  @Column({ type: 'varchar', length: 48, name: 'voice_language', nullable: true })
  voiceLanguage?: string | null;

  @Column({ type: 'varchar', length: 16, name: 'subtitle_language', nullable: true })
  subtitleLanguage?: string | null;

  @Column({ type: 'boolean', name: 'arabic_validation_passed', default: false })
  arabicValidationPassed: boolean;

  @Column({ type: 'varchar', length: 12, name: 'aspect_ratio', default: '9x16' })
  aspectRatio: string;

  @Column({ type: 'int', name: 'video_length', default: 30 })
  videoLength: number;

  @Column({ type: 'varchar', length: 120, name: 'idempotency_key', nullable: true })
  idempotencyKey?: string | null;

  @Column({ type: 'int', name: 'poll_attempts', default: 0 })
  pollAttempts: number;

  @Column({ type: 'timestamptz', name: 'last_synced_at', nullable: true })
  lastSyncedAt?: Date | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy?: string | null;

  @Column({ type: 'varchar', length: 200, name: 'created_by_email', nullable: true })
  createdByEmail?: string | null;

  @Column({ type: 'timestamptz', name: 'completed_at', nullable: true })
  completedAt?: Date | null;
}
