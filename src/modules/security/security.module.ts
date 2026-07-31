/**
 * SecurityModule
 *
 * Provides all security-related infrastructure for the MazadTN backend:
 *  - Entities: RefreshToken, BruteForce, MfaSecret
 *  - Services: BruteForceService, MfaService, TokenService, SecurityAuditService
 *  - Guards:   RolesGuard, IpWhitelistGuard, BruteForceGuard
 *  - Middleware: SecurityMiddleware (registered in AppModule or here)
 *  - Controller: SecurityController (/api/security/*)
 *
 * The JwtModule is configured here using the same secret as AuthModule
 * (ConfigModule is global, so ConfigService is always available).
 *
 * Exports all services and guards so other modules can inject them.
 */
import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';

import { RefreshToken } from './entities/refresh-token.entity';
import { BruteForce } from './entities/brute-force.entity';
import { MfaSecret } from './entities/mfa-secret.entity';

import { BruteForceService } from './services/brute-force.service';
import { MfaService } from './services/mfa.service';
import { AdminMfaEnrollmentService } from './services/admin-mfa-enrollment.service';
import { TokenService } from './services/token.service';
import { CryptoSignatureService } from './services/crypto-signature.service';
import { SecurityAuditService } from './security-audit.service';

import { RolesGuard } from './guards/roles.guard';
import { IpWhitelistGuard } from './guards/ip-whitelist.guard';
import { BruteForceGuard } from './guards/brute-force.guard';
import { MfaEnforcementGuard } from './guards/mfa-enforcement.guard';

import { SecurityMiddleware } from './middleware/security.middleware';
import { SecurityController } from './security.controller';
import { SecurityDbInitService } from './security-db-init.service';
import { getJwtSecret } from '../../config/security.config';
import { AntiCollusionModule } from '../security-engine/anti-collusion/anti-collusion.module'; // SPRINT 8

@Module({
  imports: [
    // TypeORM entities managed by this module
    TypeOrmModule.forFeature([RefreshToken, BruteForce, MfaSecret]),

    // SPRINT 8 — Anti-Collusion V1 (monitor only, gated)
    AntiCollusionModule,

    // JwtModule configured from environment (same secret as AuthModule)
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: () => ({
        // P0-3 — centralized secret resolution (fail-fast in prod)
        secret: getJwtSecret(),
        signOptions: {
          expiresIn: '15m', // Access token is always 15 min
          algorithm: 'HS256',
        },
      }),
    }),
  ],

  controllers: [SecurityController],

  providers: [
    // DB init FIRST — creates tables before other services run their cleanup
    SecurityDbInitService,

    // Services
    BruteForceService,
    MfaService,
    AdminMfaEnrollmentService, // SPRINT 5-A : indicateurs MFA admin (monitor only)
    TokenService,
    SecurityAuditService,
    CryptoSignatureService, // PHASE 5B : signatures Ed25519

    // Guards
    RolesGuard,
    IpWhitelistGuard,
    BruteForceGuard,
    MfaEnforcementGuard,
  ],

  exports: [
    // Export services for use in AuthModule, UsersModule, etc.
    BruteForceService,
    MfaService,
    TokenService,
    SecurityAuditService,
    CryptoSignatureService, // PHASE 5B : exposé pour LegalSignatureService

    // Export guards for use as global guards or in other modules
    RolesGuard,
    IpWhitelistGuard,
    BruteForceGuard,
    MfaEnforcementGuard,

    // Export JwtModule so other modules can inject JwtService
    JwtModule,
  ],
})
export class SecurityModule implements NestModule {
  /**
   * Apply SecurityMiddleware to all routes.
   * This adds security headers and request logging globally.
   *
   * To restrict to specific paths, use:
   *   .forRoutes({ path: 'api/*', method: RequestMethod.ALL })
   */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(SecurityMiddleware)
      .forRoutes({ path: '*path', method: RequestMethod.ALL });
  }
}
