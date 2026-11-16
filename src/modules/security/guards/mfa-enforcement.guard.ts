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
 *          Comptes démo avec env MFA_BYPASS_DEMO_ACCOUNTS=true + email contenant "demo".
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
import {
  evaluateMfaBypass,
  isBailiffMfaEnforcementEnabled,
  isMfaDemoBypassEnabled,
  isMfaSuperAdminBypassEnabled,
  isProduction,
} from '../../../config/security.config';
import {
  BAILIFF_ROLE_ALIASES,
  isBailiffRole,
} from '../../../common/auth/role-aliases';

const ROLES_REQUIRING_MFA = new Set<string>([
  // P0-16 : alias huissier centralisés (bailiff/huissier/auctioneer)
  ...BAILIFF_ROLE_ALIASES,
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

    // Politique MFA huissier (décision produit 2026-08-03) : les rôles
    // bailiff/auctioneer/huissier ne sont soumis à l'obligation MFA QUE si le
    // flag dédié MFA_ENFORCE_BAILIFFS=true. Par défaut OFF → l'espace huissier
    // conserve son authentification habituelle (activation MFA reportée).
    // N'AFFECTE PAS les administrateurs (admin/super_admin), toujours enforced.
    if (isBailiffRole(role) && !isBailiffMfaEnforcementEnabled()) {
      return true;
    }

    // P0-4 — Centralized MFA-bypass policy.
    // In production, a bypass is honored ONLY for an email present in the
    // explicit MFA_DEMO_BYPASS_EMAILS allowlist; a bare MFA_BYPASS_* flag with
    // an empty allowlist no longer disables MFA for everyone. Every honored
    // bypass — and every denied attempt despite an active flag — is logged
    // CRITICAL for the security audit.
    if (isMfaDemoBypassEnabled() || isMfaSuperAdminBypassEnabled()) {
      const decision = evaluateMfaBypass(role, user.email);
      const who = `user=${user.sub || user.id} role=${role} email=${user.email || 'N/A'}`;
      if (decision.bypass) {
        this.logger.error(
          `[MFA][P0-4][CRITICAL] Bypass HONORED (${decision.reason}) for ${who}`,
        );
        return true;
      }
      if (isProduction()) {
        // Flag active but this account is not allow-listed → bypass refused,
        // fall through to standard MFA enforcement.
        this.logger.error(
          `[MFA][P0-4][CRITICAL] Bypass REFUSED in production (${decision.reason}) for ${who} — enforcing MFA`,
        );
      }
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
