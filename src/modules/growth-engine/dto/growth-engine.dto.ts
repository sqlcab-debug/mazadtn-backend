import { IsBoolean, IsObject, IsOptional, IsString, MinLength } from 'class-validator';

export class SetConsentDto {
  @IsOptional() @IsBoolean() email?: boolean;
  @IsOptional() @IsBoolean() sms?: boolean;
  @IsOptional() @IsBoolean() whatsapp?: boolean;
  @IsOptional() @IsBoolean() push?: boolean;
  @IsOptional() @IsBoolean() profiling?: boolean;
  @IsOptional() @IsBoolean() ads?: boolean;
}

export class CreateCampaignDto {
  @IsString() @MinLength(2) name!: string;
  @IsOptional() @IsString() channel?: string;
  @IsOptional() @IsString() segmentKey?: string;
  @IsOptional() @IsString() description?: string;
}

export class UpdateCampaignDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() segmentKey?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() status?: string;
}

export class TrackDto {
  @IsString() @MinLength(2) eventType!: string;
  @IsString() @MinLength(2) destination!: string;
  @IsOptional() @IsString() userId?: string;
  @IsOptional() @IsObject() payload?: Record<string, unknown>;
}

export class KillSwitchDto {
  @IsOptional() @IsString() reason?: string;
}
