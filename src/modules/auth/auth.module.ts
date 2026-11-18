import { User } from '../users/entities/user.entity';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { UsersModule } from '../users/users.module';
import { EmailModule } from '../email/email.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
// AD (DEV only) — parcours de connexion Active Directory, inerte sans AD_DEV_ENABLED=true.
import { AdAuthController } from './ad/ad-auth.controller';
import { AdAuthService } from './ad/ad-auth.service';
import { AdSsoController } from './ad/ad-sso.controller';
import { AdSsoService } from './ad/ad-sso.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { MfaSecret } from '../security/entities/mfa-secret.entity';
import { MfaService } from '../security/services/mfa.service';
import { getJwtSecret } from '../../config/security.config';
import { CrmModule } from '../crm/crm.module';
import { CgvModule } from '../cgv/cgv.module';
import { TurnstileModule } from '../turnstile/turnstile.module';

@Module({
  imports: [
    UsersModule,
    EmailModule,
    PassportModule,
    CrmModule,            // CRM — auto-enrôlement à l'inscription
    CgvModule,            // CGV — enregistrement de l'acceptation à l'inscription
    TurnstileModule,      // SPRINT 4 — Turnstile soft mode (désactivé par défaut)
    TypeOrmModule.forFeature([MfaSecret]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        // P0-3 — centralized secret resolution (fail-fast in prod)
        secret: getJwtSecret(),
        signOptions: {
          expiresIn: (config.get<string>('JWT_EXPIRES_IN') || '8h') as any,
        },
      }),
    }),
  ],
  controllers: [AuthController, AdAuthController, AdSsoController],
  providers: [AuthService, JwtStrategy, MfaService, AdAuthService, AdSsoService],
  exports: [AuthService],
})
export class AuthModule {}
