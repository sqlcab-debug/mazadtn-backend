import { Body, Controller, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../security/decorators/public.decorator';
import { AdAuthService } from './ad-auth.service';

/**
 * Parcours de connexion Active Directory — DEV UNIQUEMENT, DISTINCT du login classique.
 *
 * Endpoint : POST /api/auth/ad/login   body: { username, password }
 *
 * - Inerte tant que `AD_DEV_ENABLED=true` n'est pas posé (le service refuse).
 * - N'est PAS branché dans l'UI (aucun changement frontend) tant que les tests
 *   de sécurité ne sont pas validés.
 * - Le mot de passe transite uniquement pour le bind LDAPS ; jamais stocké/loggé.
 */
@Controller('auth/ad')
export class AdAuthController {
  constructor(private readonly adAuth: AdAuthService) {}

  // Route publique (hors guard JWT global), comme le login classique.
  @Public()
  // Anti-brute-force : 5 tentatives / minute / IP (plus strict que le login classique).
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @Post('login')
  async login(
    @Body() body: { username?: string; password?: string },
    @Req() req: any,
  ) {
    return this.adAuth.adLogin(body?.username || '', body?.password || '', req?.ip);
  }
}
