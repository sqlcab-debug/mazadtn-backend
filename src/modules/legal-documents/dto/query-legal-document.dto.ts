/**
 * QueryLegalDocumentDto
 * (Sprint legal-documents 2026-05-26)
 *
 * DTO pour les requêtes de consultation des procès-verbaux.
 * Utilisé par le contrôleur GET /legal-documents.
 */
import { IsEnum, IsOptional, IsUUID, IsInt, Min, Max } from 'class-validator';
import { Transform } from 'class-transformer';
import { LEGAL_DOCUMENT_ACTION_TYPES } from '../entities/legal-document.entity';
import type { LegalDocumentActionType } from '../entities/legal-document.entity';

export class QueryLegalDocumentDto {
  /** Filtrer par vente */
  @IsOptional()
  @IsUUID()
  saleId?: string;

  /** Filtrer par type d'action */
  @IsOptional()
  @IsEnum(LEGAL_DOCUMENT_ACTION_TYPES)
  actionType?: LegalDocumentActionType;

  /** Filtrer par acteur */
  @IsOptional()
  @IsUUID()
  generatedBy?: string;

  /** Pagination — nombre de résultats (défaut: 20, max: 100) */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Transform(({ value }) => parseInt(value, 10))
  limit?: number = 20;

  /** Pagination — offset */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Transform(({ value }) => parseInt(value, 10))
  offset?: number = 0;
}
