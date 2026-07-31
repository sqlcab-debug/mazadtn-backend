/**
 * CreateLegalDocumentDto
 * (Sprint legal-documents 2026-05-26)
 *
 * Payload interne — JAMAIS exposé directement via HTTP POST public.
 * Le LegalDocumentService est appelé uniquement en fire-and-forget
 * depuis les services métier (LegalService, CancellationsService).
 */
import { IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';
import { LEGAL_DOCUMENT_ACTION_TYPES } from '../entities/legal-document.entity';
import type { LegalDocumentActionType } from '../entities/legal-document.entity';

export class CreateLegalDocumentDto {
  /** Vente concernée */
  @IsOptional()
  @IsUUID()
  saleId?: string | null;

  /** Review juridique associée */
  @IsOptional()
  @IsUUID()
  legalReviewId?: string | null;

  /** Type d'action déclencheur */
  @IsEnum(LEGAL_DOCUMENT_ACTION_TYPES)
  actionType!: LegalDocumentActionType;

  /** ID de l'acteur ayant déclenché l'action */
  @IsUUID()
  generatedBy!: string;

  /** Rôle de l'acteur */
  @IsString()
  generatedByRole!: string;

  /** Email de l'acteur */
  @IsOptional()
  @IsString()
  generatedByEmail?: string | null;

  /** IP source (depuis req.ip) */
  @IsOptional()
  @IsString()
  ipAddress?: string | null;

  /** User-Agent */
  @IsOptional()
  @IsString()
  userAgent?: string | null;

  /** Session MFA (depuis headers ou token) */
  @IsOptional()
  @IsString()
  mfaSessionId?: string | null;

  /** Snapshot complet des données métier au moment de l'action */
  contextSnapshot?: Record<string, any>;
}
