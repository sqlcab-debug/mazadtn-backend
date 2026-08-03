/**
 * LegalDocument — Procès-Verbal Numérique d'Huissier
 * (Sprint legal-documents 2026-05-26)
 *
 * Représente un procès-verbal officiel généré automatiquement après chaque
 * action juridique critique du workflow huissier.
 *
 * IMMUABILITÉ GARANTIE PAR :
 *  1. Trigger PostgreSQL `trg_legal_documents_append_only` → empêche UPDATE/DELETE
 *  2. Aucune méthode update/delete dans LegalDocumentService
 *  3. S3 versioning activé — aucune suppression autorisée
 *  4. Hash chain (previous_hash → current_hash) — toute altération est détectable
 *
 * JAMAIS de synchronize:true — DDL géré manuellement dans DDL-LEGAL-DOCUMENTS.sql
 */
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type LegalDocumentActionType =
  | 'sale_publication'       // supervisor-publish → vente publiée
  | 'bailiff_assignment'     // assignation d'un huissier
  | 'legal_resubmit'         // huissier remet au superviseur
  | 'sale_rejection'         // rejet par huissier
  | 'cancellation_approved'  // annulation approuvée
  | 'cancellation_rejected'  // annulation rejetée
  | 'bailiff_decision'       // décision huissier sur annulation
  | 'sale_freeze'            // gel d'une vente
  | 'sale_reopen';           // réouverture d'une vente

export const LEGAL_DOCUMENT_ACTION_TYPES: LegalDocumentActionType[] = [
  'sale_publication',
  'bailiff_assignment',
  'legal_resubmit',
  'sale_rejection',
  'cancellation_approved',
  'cancellation_rejected',
  'bailiff_decision',
  'sale_freeze',
  'sale_reopen',
];

/** Libellés FR pour chaque type d'action (utilisés dans le PDF) */
export const LEGAL_DOCUMENT_ACTION_LABELS: Record<LegalDocumentActionType, string> = {
  sale_publication:       'Publication de Vente aux Enchères',
  bailiff_assignment:     'Assignation d\'Huissier',
  legal_resubmit:         'Validation Juridique par l\'Huissier',
  sale_rejection:         'Rejet Juridique de Vente',
  cancellation_approved:  'Approbation d\'Annulation',
  cancellation_rejected:  'Rejet d\'Annulation',
  bailiff_decision:       'Décision d\'Huissier (Annulation)',
  sale_freeze:            'Gel de Vente aux Enchères',
  sale_reopen:            'Réouverture de Vente aux Enchères',
};

@Entity({ name: 'legal_documents', schema: 'mazadtn' })
@Index('idx_legal_documents_sale_id', ['saleId'])
@Index('idx_legal_documents_action_type', ['actionType'])
@Index('idx_legal_documents_generated_by', ['generatedBy'])
@Index('idx_legal_documents_created_at', ['createdAt'])
export class LegalDocument {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** Vente concernée (nullable : certains PV sont hors vente) */
  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId!: string | null;

  /** Review juridique associée */
  @Column({ name: 'legal_review_id', type: 'uuid', nullable: true })
  legalReviewId!: string | null;

  /** Nature de l'action ayant déclenché ce PV */
  @Column({ name: 'action_type', type: 'varchar', length: 64 })
  actionType!: LegalDocumentActionType;

  /**
   * Numéro séquentiel du PV — format PV-MZT-{YYYY}-{000000001}
   * Exemple : PV-MZT-2026-000000001
   * UNIQUE — garanti par contrainte DB et trigger
   */
  @Column({ name: 'document_number', type: 'varchar', length: 64, unique: true })
  documentNumber!: string;

  /**
   * Numéro officiel en alphabet arabe — م.إ-مزاد-{YYYY}-{000000001}
   * Affiché sur la page 1 du PDF (version légale arabe).
   * Nullable pour rétrocompatibilité.
   */
  @Column({ name: 'document_number_ar', type: 'varchar', length: 128, nullable: true })
  documentNumberAr!: string | null;

  /** ID de l'utilisateur qui a déclenché l'action (superviseur ou huissier) */
  @Column({ name: 'generated_by', type: 'uuid' })
  generatedBy!: string;

  /** Rôle de l'acteur ('supervisor', 'bailiff', 'admin', 'super_admin') */
  @Column({ name: 'generated_by_role', type: 'varchar', length: 64 })
  generatedByRole!: string;

  /** Email de l'acteur (pour affichage dans le PV) */
  @Column({ name: 'generated_by_email', type: 'varchar', length: 255, nullable: true })
  generatedByEmail!: string | null;

  /**
   * Clé S3 du fichier PDF (ex: legal-documents/2026/05/26/PV-20260526-3F7A2C1B.pdf)
   * NULL si génération PDF échoue (ne doit pas bloquer l'enregistrement)
   */
  @Column({ name: 'pdf_s3_key', type: 'varchar', length: 1024, nullable: true })
  pdfS3Key!: string | null;

  /** SHA-256 du contenu PDF binaire — permet de vérifier l'intégrité du fichier */
  @Column({ name: 'pdf_sha256', type: 'char', length: 64, nullable: true })
  pdfSha256!: string | null;

  /** Hash SHA-256 du document précédent dans la chaîne (NULL pour le 1er) */
  @Column({ name: 'previous_hash', type: 'char', length: 64, nullable: true })
  previousHash!: string | null;

  /** Hash SHA-256 de ce document (computed : hash(previous_hash + payload_canonical)) */
  @Column({ name: 'current_hash', type: 'char', length: 64, nullable: true })
  currentHash!: string | null;

  /** ID de la LegalSignature créée pour ce PV (FK logique) */
  @Column({ name: 'signature_id', type: 'uuid', nullable: true })
  signatureId!: string | null;

  /**
   * F0.2 — Hash documentaire SHA-256 des données financières du settlement
   * officiel (prix adjugé, commissions TTC, net vendeur, settlement id/date).
   * NULL si FINANCIAL_SETTLEMENT_ENGINE_ENABLED=false (aucun settlement source).
   */
  @Column({ name: 'pv_hash', type: 'char', length: 64, nullable: true })
  pvHash!: string | null;

  /** F0.2 — ID du financial_settlement (LOCKED) source du bloc financier du PV. */
  @Column({ name: 'settlement_id', type: 'uuid', nullable: true })
  settlementId!: string | null;

  /**
   * Snapshot JSONB complet et immuable de l'état au moment de la génération.
   * Contient : sale, lots, bailiff, review, actor, timestamp, hash chain, etc.
   * Ce snapshot constitue la preuve judiciaire principale.
   */
  @Column({ name: 'immutable_snapshot', type: 'jsonb', nullable: true })
  immutableSnapshot!: Record<string, any> | null;

  /**
   * Token UUID unique pour vérification via QR code.
   * Exposé dans l'URL du QR code : GET /api/legal-documents/verify/:token
   * DEFAULT gen_random_uuid() assuré par la DB et par la valeur par défaut du service.
   */
  @Column({
    name: 'qr_verification_token',
    type: 'uuid',
    unique: true,
    default: () => 'gen_random_uuid()',
  })
  qrVerificationToken!: string;

  /** IP de l'acteur au moment de l'action */
  @Column({ name: 'ip_address', type: 'varchar', length: 45, nullable: true })
  ipAddress!: string | null;

  /** User-Agent du navigateur/client */
  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent!: string | null;

  /** ID de session MFA (pour traçabilité huissier) */
  @Column({ name: 'mfa_session_id', type: 'varchar', length: 255, nullable: true })
  mfaSessionId!: string | null;

  /** Timestamp de création (immuable) */
  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  createdAt!: Date;

  /** Timestamp d'archivage en stockage froid (NULL = stockage chaud actif) */
  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt!: Date | null;

  /**
   * Timestamp de révocation (NULL = document valide).
   * UNIQUEMENT en cas d'erreur grave (doublon technique, fraude avérée).
   * Une révocation doit être tracée dans activity_logs avec justification.
   * La révocation ne supprime PAS le document (append-only).
   */
  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;
}
