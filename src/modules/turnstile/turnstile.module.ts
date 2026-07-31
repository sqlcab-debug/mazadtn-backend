import { Module } from '@nestjs/common';
import { TurnstileService } from './turnstile.service';

/**
 * SPRINT 4 — Module Turnstile (soft mode). Fournit TurnstileService.
 * N'enregistre AUCUNE entité (logging via DataSource brut) → aucun effet
 * `synchronize`. Importé par AuthModule pour protéger login/register/forgot.
 */
@Module({
  providers: [TurnstileService],
  exports: [TurnstileService],
})
export class TurnstileModule {}
