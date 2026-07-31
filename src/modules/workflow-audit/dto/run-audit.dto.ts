import { IsIn, IsOptional, IsUUID, IsDateString } from 'class-validator';

export class RunAuditDto {
  @IsOptional()
  @IsIn(['HUISSIER', 'SUPERVISEUR', 'VENTE'])
  space?: 'HUISSIER' | 'SUPERVISEUR' | 'VENTE';

  @IsOptional()
  @IsUUID()
  saleId?: string;

  @IsOptional()
  @IsDateString()
  periodFrom?: string;

  @IsOptional()
  @IsDateString()
  periodTo?: string;
}
