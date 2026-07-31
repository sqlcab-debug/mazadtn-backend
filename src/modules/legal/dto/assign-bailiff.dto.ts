import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class AssignBailiffDto {
  @IsUUID('4', { message: "L'identifiant huissier doit être un UUID valide." })
  bailiffId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}
