import { Controller, Get, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../security/decorators/public.decorator';
import { AdSsoService } from './ad-sso.service';

/**
 * SSO Windows (Kerberos/SPNEGO) — DEV UNIQUEMENT.
 * Endpoint : GET /api/auth/sso  (protégé par Negotiate au niveau du proxy nginx).
 * Le backend lit l'identité authentifiée (`X-SSO-User`) UNIQUEMENT si le secret de
 * confiance (`X-SSO-Secret`, posé par nginx) correspond. `@Public()` = hors guard JWT global.
 */
@Controller('auth/sso')
export class AdSsoController {
  constructor(private readonly sso: AdSsoService) {}

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Get()
  async login(@Req() req: any) {
    return this.sso.login(req.headers['x-sso-user'], req.headers['x-sso-secret']);
  }
}
