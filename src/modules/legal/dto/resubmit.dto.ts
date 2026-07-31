import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ResubmitDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class SupervisorPublishDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class RejectLegalDto {
  @IsString({ message: 'Le motif de rejet est requis.' })
  @MaxLength(2000)
  reason!: string;
}
