import { IsString, MinLength } from 'class-validator';

export class BrevoConfigDto {
  @IsString()
  @MinLength(20)
  apiKey!: string;
}
