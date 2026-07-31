import { IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { DISMISS_CODES, COMMENT_TYPES } from '../workflow-case.constants';

/** DTO générique des commandes de traitement (V4-A). Champs optionnels validés selon l'action. */
export class CaseActionDto {
  @IsOptional() @IsUUID() assignedTo?: string;
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
  @IsOptional() @IsString() @MaxLength(2000) instructions?: string;
  @IsOptional() @IsString() @MaxLength(4000) comment?: string;
  @IsOptional() @IsIn(DISMISS_CODES as unknown as string[]) reasonCode?: string;
  @IsOptional() @IsString() @MaxLength(500) reference?: string;
  @IsOptional() @IsInt() @Min(0) expectedVersion?: number;
}

export class CaseCommentDto {
  @IsString() @MaxLength(4000) comment!: string;
  @IsOptional() @IsIn(COMMENT_TYPES as unknown as string[]) commentType?: string;
  @IsOptional() @IsString() @MaxLength(500) reference?: string;
}
