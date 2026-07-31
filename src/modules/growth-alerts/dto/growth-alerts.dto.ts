import { IsBoolean, IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { AlertChannel, AlertPriority, ALL_RULE_TYPES } from '../growth-alerts.constants';

const CHANNELS = Object.values(AlertChannel);
const PRIORITIES = Object.values(AlertPriority);

export class CreateAlertRuleDto {
  @IsString()
  @IsIn(ALL_RULE_TYPES as string[])
  ruleType!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  label?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, any>;

  @IsOptional()
  @IsIn(CHANNELS as string[])
  channel?: string;

  @IsOptional()
  @IsIn(PRIORITIES as string[])
  priority?: string;
}

export class UpdateAlertRuleDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  label?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, any>;

  @IsOptional()
  @IsIn(CHANNELS as string[])
  channel?: string;

  @IsOptional()
  @IsIn(PRIORITIES as string[])
  priority?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
