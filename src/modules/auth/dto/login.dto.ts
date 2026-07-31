import { IsEmail, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  @IsNotEmpty()
  password: string;

  /**
   * SPRINT 4 — Token Cloudflare Turnstile (optionnel). Requis seulement si
   * TURNSTILE_LOGIN_ENABLED=true. Doit être whitelisté ici, sinon le
   * ValidationPipe (forbidNonWhitelisted) rejetterait la requête.
   */
  @IsOptional()
  @IsString()
  turnstileToken?: string;
}