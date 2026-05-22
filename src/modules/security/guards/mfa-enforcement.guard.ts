/**
 * MfaEnforcementGuard (PHASE 5A — sprint hardening 2026-05-22)
 *
 * Refuse l'accès aux endpoints critiques pour les rôles à privilèges si la
 * MFA TOTP n'est pas activée sur le compte. Empêche un huissier / admin /
 * super_admin compromis (mot de passe volé sans MFA) de signer des décisions
 * juridiques irréversibles.
 *
 * Réponse : HTTP 428 Precondition Required + code 'MFA_ENROLLMENT_REQUIRED'
 *           pour que le frontend redirige vers la page d'enrollment.
 *
 * Bypass : SUPER_ADMIN avec env MFA_BYPASS_SUPER_ADMIN=true (cas test/recovery).
 *
 * Roles concernés : bailiff / huissier / auctioneer / admin / super_admin.
 * Les buyers / sellers / supervisors ne sont PAS concernés (MFA optionnelle).
 */
import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { MfaService } from '../services/mfa.service';

const ROLES_REQUIRING_MFA = new Set([
  'bailiff',
  'huissier',
  'auctioneer',
  'admin',
  'super_admin',
  'superadmin',
  'administrator',
]);

@Injectable()
export class MfaEnforcementGuard implements CanActivate {
  private readonly logger = new Logger(MfaEnforcementGuard.name);

  constructor(private readonly mfaService: MfaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req?.user;

    // Pas d'utilisateur (route publique, JwtAuthGuard ne s'est pas appliqué)
    // → laisser passer ; les autres guards géreront.
    if (!user) return true;

    const role = String(user.role || '').toLowerCase();
    if (!ROLES_REQUIRING_MFA.has(role)) return true;

    // Bypass super_admin pour cas test/recovery (env-gated)
    if (
      process.env.MFA_BYPASS_SUPER_ADMIN === 'true' &&
      (role === 'super_admin' || role === 'superadmin')
    ) {
      this.logger.warn(
        `MFA bypass activé pour super_admin ${user.sub || user.id} — vérifiez MFA_BYPASS_SUPER_ADMIN en prod !`,
      );
      return true;
    }

    const userId = user.sub || user.id;
    if (!userId) {
      throw new HttpException(
        {
          statusCode: HttpStatus.UNAUTHORIZED,
          error: 'INVALID_TOKEN',
          message: 'Identifiant utilisateur manquant dans le token.',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    const isEnabled = await this.mfaService.isMfaEnabled(userId);
    if (!isEnabled) {
      this.logger.warn(
        `[MFA] Action bloquée pour user=${userId} role=${role} — MFA non activée`,
      );
      throw new HttpException(
        {
          statusCode: 428, // Precondition Required
          error: 'MFA_ENROLLMENT_REQUIRED',
          message:
            'Cette action requiert une authentification à deux facteurs (MFA TOTP). ' +
            'Activez la MFA dans votre profil pour continuer.',
          requiredRole: role,
          enrollmentUrl: '/api/security/mfa/setup',
        },
        428,
      );
    }

    return true;
  }
}
