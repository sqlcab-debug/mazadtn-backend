import { Column, Entity, Index } from 'typeorm';
import { AppBaseEntity } from '../../../common/entities/base.entity';

/**
 * F1.4 EVOL 1 — Pièce jointe officielle d'un ticket de support.
 * Fichier stocké en S3 privé (SSE AES256) ; téléchargement par URL signée.
 * 100 % ADDITIF. Aucune FK dure vers le métier.
 */
@Entity({ name: 'support_attachments', schema: 'mazadtn' })
@Index('idx_support_attachments_ticket', ['ticketId'])
export class SupportAttachment extends AppBaseEntity {
  @Column({ name: 'ticket_id', type: 'uuid' })
  ticketId: string;

  @Column({ name: 'message_id', type: 'uuid', nullable: true })
  messageId: string | null;

  @Column({ name: 'uploaded_by', type: 'uuid', nullable: true })
  uploadedBy: string | null;

  @Column({ name: 'uploaded_by_role', type: 'varchar', length: 20, nullable: true })
  uploadedByRole: string | null;

  /** Nom serveur sécurisé (sans extension d'origine non maîtrisée). */
  @Column({ name: 'filename', type: 'varchar', length: 255 })
  filename: string;

  /** Nom d'origine fourni par le client (non fiable). */
  @Column({ name: 'original_filename', type: 'varchar', length: 255 })
  originalFilename: string;

  @Column({ name: 'mime_type', type: 'varchar', length: 100 })
  mimeType: string;

  @Column({ name: 'size', type: 'integer' })
  size: number;

  /** Clé S3 privée. */
  @Column({ name: 'storage_key', type: 'varchar', length: 400 })
  storageKey: string;

  /** SHA-256 du contenu (intégrité). */
  @Column({ name: 'checksum', type: 'varchar', length: 64, nullable: true })
  checksum: string | null;
}
