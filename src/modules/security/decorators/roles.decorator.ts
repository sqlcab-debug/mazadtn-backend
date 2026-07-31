/**
 * Roles Decorator & UserRole Enum
 *
 * Usage:
 *   @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
 *   @Get('admin-only')
 *   adminRoute() {}
 *
 * The RolesGuard reads this metadata to enforce role-based access control.
 */
import { SetMetadata } from '@nestjs/common';

/**
 * Application-wide user roles. Mirror the DB enum values.
 *
 * P16-FIX (2026-05-25) — Aliases documentés :
 *   BAILIFF ('bailiff') est la valeur canonique.
 *   Les valeurs 'huissier' et 'auctioneer' sont des ALIAS NON-OFFICIELS
 *   normalisés vers BAILIFF par RolesGuard (5b) et MfaEnforcementGuard.
 *   Ces alias sont tolérés pour compatibilité avec d'anciens tokens JWT.
 *
 *   ⚠ NE PAS utiliser UserRole.BAILIFF_ALIAS ou similaire dans @Roles() :
 *      la normalisation se fait avant la vérification du rôle, donc un user
 *      avec role='auctioneer' sera vu comme UserRole.BAILIFF = 'bailiff'.
 *      Utilisez toujours UserRole.BAILIFF dans les décorateurs @Roles().
 *
 *   Mirror : BAILIFF_ROLES dans cancellations.enums.ts + BailiffGuard.
 */
export enum UserRole {
  SUPER_ADMIN = 'super_admin',
  ADMIN = 'admin',
  SUPERVISOR = 'supervisor',
  MODERATOR = 'moderator',
  /** Huissier de justice. Aliases tolérés (JWT legacy) : 'huissier', 'auctioneer' → normalisés vers BAILIFF. */
  BAILIFF = 'bailiff',
  SELLER = 'seller',
  BUYER = 'buyer',
  GUEST = 'guest',
}

/** Metadata key used by RolesGuard */
export const ROLES_KEY = 'roles';

/**
 * Attach required roles to a route handler or controller.
 * Multiple roles are treated as OR — user must have at least one.
 */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
