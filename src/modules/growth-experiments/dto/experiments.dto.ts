import {
  IsArray, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ALL_AUDIENCE_TYPES } from '../growth-experiments.constants';

class VariantDto {
  @IsString() @MinLength(1) @MaxLength(40) key!: string;
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1000) weight?: number;
  @IsOptional() isControl?: boolean;
  @IsOptional() @IsObject() config?: Record<string, any>;
}
class AudienceDto {
  @IsIn(ALL_AUDIENCE_TYPES) audienceType!: string;
  @IsOptional() @IsObject() config?: Record<string, any>;
}
class GuardrailDto {
  @IsString() metricKey!: string;
  @IsNumber() threshold!: number;
  @IsOptional() @IsIn(['above', 'below']) direction?: string;
  @IsOptional() @IsIn(['rollback', 'pause']) action?: string;
}

export class CreateExperimentDto {
  @IsString() @MinLength(2) @MaxLength(80) key!: string;
  @IsString() @MinLength(2) @MaxLength(160) name!: string;
  @IsOptional() @IsString() description?: string;
  @IsString() @MinLength(2) @MaxLength(80) featureKey!: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) trafficPercent?: number;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => VariantDto) variants?: VariantDto[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => AudienceDto) audiences?: AudienceDto[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => GuardrailDto) guardrails?: GuardrailDto[];
}

export class UpdateExperimentDto {
  @IsOptional() @IsString() @MaxLength(160) name?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) trafficPercent?: number;
}

export class RollbackDto {
  @IsOptional() @IsString() @MaxLength(120) reason?: string;
}
