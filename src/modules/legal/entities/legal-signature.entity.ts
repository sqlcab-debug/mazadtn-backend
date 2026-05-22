/**
 * LegalSignature (PHASE 5B — sprint hardening 2026-05-22)
 *
 * Enregistre chaque signature cryptographique d'une décision juridique.
 * Append-only : aucune update/delete exposée par le service.
 *
 * resource_type identifie la nature de l'action :
 *   - 'sale_publication'    : supervisor-publish d'une vente
 *   - 'bailiff_assignment'  : assignation d'un huissier
 *   - 'legal_resubmit'      : huissier renvoie au superviseur
 *   - 'legal_decision'      : autres décisions (réservé)
 *
 * payload_canonical contient le JSON exact (clés triées) qui a été signé.
 * Le tribunal peut le re-canonicaliser et vérifier la signature offline
 * avec la clé publique exposée via /api/legal/signatures/public-key.
 */
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type LegalSignatureResourceType =
  | 'sale_publication'
  | 'bailiff_assignment'
  | 'legal_resubmit'
  | 'legal_decision';

@Entity({ name: 'legal_signatures', schema: 'mazadtn' })
@Index('idx_legal_signatures_resource', ['resourceType', 'resourceId'])
@Index('idx_legal_signatures_sale', ['saleId'])
@Index('idx_legal_signatures_signed_by', ['signedByUserId'])
@Index('idx_legal_signatures_signed_at', ['signedAt'])
export class LegalSignature {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'resource_type', type: 'varchar', length: 64 })
  resourceType!: LegalSignatureResourceType;

  @Column({ name: 'resource_id', type: 'uuid' })
  resourceId!: string;

  /** sale_id pour pouvoir requêter "toutes les signatures d'une vente" */
  @Column({ name: 'sale_id', type: 'uuid', nullable: true })
  saleId!: string | null;

  @Column({ name: 'signed_by_user_id', type: 'uuid', nullable: true })
  signedByUserId!: string | null;

  @Column({ name: 'signed_by_role', type: 'varchar', length: 64, nullable: true })
  signedByRole!: string | null;

  /** SHA-256 hex du payload canonique signé */
  @Column({ name: 'payload_hash', type: 'char', length: 64 })
  payloadHash!: string;

  /** JSON canonique exact qui a été signé — preuve reproductible */
  @Column({ name: 'payload_canonical', type: 'jsonb' })
  payloadCanonical!: Record<string, any>;

  /** Signature base64 */
  @Column({ name: 'signature', type: 'text' })
  signature!: string;

  /** Toujours 'ed25519' pour cette phase */
  @Column({ name: 'algorithm', type: 'varchar', length: 32, default: 'ed25519' })
  algorithm!: string;

  /** SHA-256 de la PEM publique — identifie la clé de signature utilisée */
  @Column({ name: 'public_key_fingerprint', type: 'char', length: 64 })
  publicKeyFingerprint!: string;

  @CreateDateColumn({
    name: 'signed_at',
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  signedAt!: Date;

  @Column({ name: 'metadata', type: 'jsonb', nullable: true })
  metadata!: Record<string, any> | null;
}
