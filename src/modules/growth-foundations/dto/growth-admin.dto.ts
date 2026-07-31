import { IsBoolean, IsISO8601, IsOptional, IsString, MinLength } from 'class-validator';

export class SetFlagDto {
  @IsString()
  @MinLength(3)
  key!: string;

  @IsBoolean()
  value!: boolean;
}

export class ReplayEventDto {
  @IsString()
  @MinLength(8)
  eventId!: string;
}

export class ReplayTypeDto {
  @IsString()
  @MinLength(3)
  eventType!: string;
}

export class ReplayPeriodDto {
  @IsISO8601()
  from!: string;

  @IsISO8601()
  to!: string;

  @IsOptional()
  @IsString()
  eventType?: string;
}
