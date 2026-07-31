import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { getJwtSecret } from '../../../config/security.config';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      // P0-3 — fail-fast in prod, ephemeral dev secret if absent (no hardcoded literal)
      secretOrKey: getJwtSecret(),
    });
  }

  async validate(payload: any) {
    // SPRINT 4.5 — Faille MFA critique corrigée : un "partial token" (mfa_pending)
    // est émis APRÈS le mot de passe mais AVANT la vérification du 2e facteur.
    // Il ne doit JAMAIS servir de credential Bearer pour une ressource protégée
    // (sinon le mot de passe seul suffirait à accéder aux routes MFA — bypass).
    // Le flux MFA légitime transmet ce jeton dans le BODY (verifyPartialToken),
    // pas dans l'en-tête Authorization → ce rejet ne casse pas l'enrôlement/vérif.
    if (payload?.mfa_pending === true) {
      throw new UnauthorizedException(
        'Authentification à deux facteurs non complétée.',
      );
    }
    return payload;
  }
}
