import { Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { Injectable, UnauthorizedException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { UsersService } from '../users/users.service';
import { CrmService } from '../crm/crm.service';
import { CgvService } from '../cgv/cgv.service';
import { LoginDto } from './dto/login.dto';
import { EmailService } from '../email/email.service';
import { MfaService } from '../security/services/mfa.service';
import { normalizeRole, isBailiffRole } from '../../common/auth/role-aliases';
import { normalizeLocale } from '../../common/email-i18n';
import { normalizeGovernorate } from '../../common/tunisia-governorates';
// Auth-Pro Sprint 1 — état de complétion du compte (source de vérité serveur, additif).
import {
  getAccountCompletionState,
  phoneOtpEnabled,
  AccountCompletionState,
} from '../users/utils/account-completion.helper';
import { Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { emitGrowth } from '../../common/growth-events';

const ADMIN_ROLES = ['admin', 'super_admin', 'superadmin', 'administrator'];

/**
 * SPRINT 4.6 — Élargissement (gated) du challenge MFA au login/OAuth pour les
 * rôles à privilèges. OFF par défaut (`MFA_LOGIN_ENFORCEMENT` non posé) → AUCUN
 * changement de comportement. Quand ON : huissier (MFA activée) challengé au
 * login, et OAuth ne contourne plus le MFA des rôles critiques. Rollback = flag off.
 */
function mfaLoginEnforcementEnabled(): boolean {
  return process.env.MFA_LOGIN_ENFORCEMENT === 'true';
}
function roleRequiresMfa(role: string): boolean {
  const r = String(role || '').toLowerCase();
  return ADMIN_ROLES.includes(r) || isBailiffRole(r);
}

/** Bcrypt cost factor — 12 rounds is the recommended minimum for production */
const BCRYPT_ROUNDS = 12;

/**
 * Password complexity regex.
 * Requires:
 *  - at least 8 characters
 *  - at least one uppercase letter
 *  - at least one lowercase letter
 *  - at least one digit
 *  - at least one special character
 */
const PASSWORD_COMPLEXITY_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()\-_=+\[\]{};':"\\|,.<>/?`~]).{8,}$/;

function validatePasswordComplexity(password: string): void {
  if (!password || password.length < 8) {
    throw new BadRequestException(
      'Le mot de passe doit contenir au moins 8 caractères.',
    );
  }
  if (!PASSWORD_COMPLEXITY_REGEX.test(password)) {
    throw new BadRequestException(
      'Le mot de passe doit contenir au moins une majuscule, une minuscule, un chiffre et un caractère spécial.',
    );
  }
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,
    private readonly mfaService: MfaService,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    private readonly crm: CrmService,
    private readonly cgvService: CgvService,
    // G1.0 — bus neutre Growth (fire-and-forget, optionnel)
    @Optional()
    private readonly eventEmitter?: EventEmitter2,
  ) {}

  async login(loginDto: LoginDto) {
    const user = await this.usersService.findByEmail(loginDto.email);

    // SECURITY: use a single generic error to prevent user enumeration.
    // Timing is also normalized via bcrypt compare.
    const GENERIC_AUTH_ERROR = 'Email ou mot de passe invalide.';

    if (!user) {
      // Perform a dummy bcrypt compare to normalize timing (prevent timing attacks)
      await bcrypt.compare(loginDto.password, '$2b$12$invalidhashfortimingprotection000000000000000000000000000');
      throw new UnauthorizedException(GENERIC_AUTH_ERROR);
    }

    // Vérifier le mot de passe avant de traiter le statut pending_email
    // (normalise le timing et évite d'exposer l'existence du compte)
    const isValidPassword = await bcrypt.compare(loginDto.password, user.passwordHash);

    if (String(user.status || '').toLowerCase() === 'pending_email') {
      if (!isValidPassword) {
        throw new UnauthorizedException(GENERIC_AUTH_ERROR);
      }
      // FIX (2026-08-05) : NE PAS régénérer ni renvoyer de code ici.
      // Un code a déjà été envoyé à l'inscription (valable 1 h) et un endpoint
      // dédié `/auth/resend-verification-code` (rate-limité 3/min) permet d'en
      // redemander un explicitement. Renvoyer un code à CHAQUE login provoquait
      // un DOUBLE e-mail (inscription + auto-login du front) et invalidait le
      // code précédent (l'utilisateur saisissait un code déjà périmé).
      // On se contente d'indiquer au front que la vérification e-mail est requise.
      return { pending_email: true, email: user.email };
    }

    if (String(user.status || '').toUpperCase() !== 'ACTIVE') {
      throw new ForbiddenException('Compte non actif. Veuillez contacter le support.');
    }

    // isValidPassword déjà calculé ci-dessus

    if (!isValidPassword) {
      throw new UnauthorizedException(GENERIC_AUTH_ERROR);
    }

    // Admin accounts require TOTP before receiving a full JWT.
    // SPRINT 4.6 (gated) : on étend aux huissiers UNIQUEMENT si MFA_LOGIN_ENFORCEMENT=true
    // (OFF par défaut → comportement admin inchangé, aucun impact huissier au déploiement).
    if (
      ADMIN_ROLES.includes(String(user.role).toLowerCase()) ||
      (mfaLoginEnforcementEnabled() && isBailiffRole(user.role))
    ) {
      const partialPayload = {
        sub: user.id,
        email: user.email,
        role: normalizeRole(user.role),
        mfa_pending: true,
      };
      // Short-lived token valid only for the MFA verification step
      const partialToken = await this.jwtService.signAsync(partialPayload, { expiresIn: '10m' });

      const mfaEnabled = await this.mfaService.isMfaEnabled(user.id);
      if (mfaEnabled) {
        return { mfa_required: true, partial_token: partialToken };
      }
      // SPRINT 5-A — MONITOR ONLY : journalise un admin/huissier sans MFA au login.
      // LOG_ONLY (jamais bloquant), best-effort (fire-and-forget), gated (défaut ON).
      if (process.env.SECURITY_MFA_ADMIN_MONITOR !== 'false') {
        this.usersRepository.manager
          .query(
            `INSERT INTO mazadtn.security_events
               (user_id, role, route, method, risk_score, event_type, decision, metadata)
             VALUES ($1, $2, '/auth/login', 'POST', 80, 'ADMIN_WITHOUT_MFA', 'LOG_ONLY', $3::jsonb)`,
            [user.id, normalizeRole(user.role), JSON.stringify({ source: 'login', monitorOnly: true })],
          )
          .catch(() => {
            /* best-effort : ne jamais casser le login */
          });
      }
      return { mfa_setup_required: true, partial_token: partialToken };
    }

    await this.usersService.updateLastLogin(user.id);

    const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();

    const payload = {
      sub: user.id,
      email: user.email,
      role: normalizeRole(user.role),
      status: String(user.status),
      first_name: user.firstName || null,
      last_name: user.lastName || null,
      full_name: fullName,
    };

    const token = await this.jwtService.signAsync(payload);

    return {
      token,
      user: payload,
      // Auth-Pro Sprint 1 — indicateurs de complétion (additif, ne casse aucun client).
      ...(await this.completionFor(user)),
    };
  }

  private async verifyPartialToken(partialToken: string): Promise<any> {
    let payload: any;
    try {
      payload = await this.jwtService.verifyAsync(partialToken);
    } catch {
      throw new UnauthorizedException('Token expiré ou invalide. Recommencez la connexion.');
    }
    if (!payload?.mfa_pending) {
      throw new UnauthorizedException('Token invalide.');
    }
    return payload;
  }

  private async buildFullToken(userId: string): Promise<{ token: string; user: any }> {
    const user = await this.usersService.findById(userId);
    if (!user) throw new UnauthorizedException('Utilisateur introuvable.');
    await this.usersService.updateLastLogin(user.id);
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
    const jwtPayload = {
      sub: user.id,
      email: user.email,
      role: normalizeRole(user.role),
      status: String(user.status),
      first_name: user.firstName || null,
      last_name: user.lastName || null,
      full_name: fullName,
    };
    const token = await this.jwtService.signAsync(jwtPayload);
    // Auth-Pro Sprint 1 — complétion additive (utilisé par verify-mfa / enable-mfa).
    return { token, user: jwtPayload, ...(await this.completionFor(user)) };
  }

  async verifyMfa(partialToken: string, code: string): Promise<{ token: string; user: any }> {
    const payload = await this.verifyPartialToken(partialToken);

    // Try TOTP first, then backup code
    let valid = false;
    try {
      valid = await this.mfaService.verifyToken(payload.sub, code);
    } catch {
      valid = false;
    }
    if (!valid) {
      valid = await this.mfaService.useBackupCode(payload.sub, code);
    }
    if (!valid) {
      throw new UnauthorizedException('Code invalide. Vérifiez votre application authenticator.');
    }

    return this.buildFullToken(payload.sub);
  }

  async initMfaSetup(partialToken: string): Promise<{ qrCode: string; backupCodes: string[] }> {
    const payload = await this.verifyPartialToken(partialToken);
    const user = await this.usersService.findById(payload.sub);
    if (!user) throw new UnauthorizedException('Utilisateur introuvable.');
    const { qrCode, backupCodes } = await this.mfaService.generateSecret(payload.sub, user.email);
    return { qrCode, backupCodes };
  }

  async completeMfaSetup(partialToken: string, code: string): Promise<{ token: string; user: any }> {
    const payload = await this.verifyPartialToken(partialToken);
    const enabled = await this.mfaService.enableMfa(payload.sub, code);
    if (!enabled) {
      throw new UnauthorizedException('Code invalide. Assurez-vous d\'avoir bien scanné le QR code.');
    }
    return this.buildFullToken(payload.sub);
  }

  /**
   * Auth-Pro Sprint 1 — calcule l'état de complétion (ADDITIF, jamais bloquant).
   * Interroge les CGU (cgvService) et applique le helper PUR. Ne lève jamais :
   * en cas d'erreur, renvoie un état « non bloquant » (aucun champ manquant signalé).
   */
  private async completionFor(user: User): Promise<AccountCompletionState> {
    let termsRequired = false;
    try {
      const acc = await this.cgvService.checkAcceptance(
        (user as any).id,
        normalizeRole(user.role),
      );
      termsRequired = !!acc?.required;
    } catch {
      termsRequired = false;
    }
    return getAccountCompletionState({
      user: {
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        phoneMobile: (user as any).phoneMobile,
        isPhoneVerified: user.isPhoneVerified,
        status: user.status,
        role: user.role,
      },
      termsRequired,
      phoneVerificationEnabled: phoneOtpEnabled(),
    });
  }

  async me(userId: string) {
    const user = await this.usersService.findById(userId);

    if (!user) {
      throw new UnauthorizedException('Session invalide. Veuillez vous reconnecter.');
    }

    if (String(user.status || '').toUpperCase() !== 'ACTIVE') {
      throw new ForbiddenException('Compte non actif.');
    }

    return {
      id: user.id,
      email: user.email,
      role: normalizeRole(user.role),
      status: String(user.status),
      first_name: user.firstName || null,
      last_name: user.lastName || null,
      full_name: [user.firstName, user.lastName].filter(Boolean).join(' ').trim(),
      is_email_verified: user.isEmailVerified,
      is_phone_verified: user.isPhoneVerified,
      phone: user.phone || null,
      language_code: user.languageCode || null,
      last_login_at: user.lastLoginAt || null,
      created_at: user.createdAt,
      updated_at: user.updatedAt || null,
      // Auth-Pro Sprint 1 — indicateurs de complétion (additif).
      ...(await this.completionFor(user)),
    };
  }

  async register(data: any, ip?: string) {
    const email = String(data?.email || data?.mail || '').trim().toLowerCase();
    const password = String(data?.password || '');

    const accountTypeRaw = String(
      data?.accountType ||
      data?.account_type ||
      data?.type_compte ||
      data?.typeCompte ||
      data?.role ||
      'buyer'
    ).trim().toLowerCase();

    const isSeller =
      ['seller', 'vendeur', 'vendor'].includes(accountTypeRaw);

    const companyName = String(
      data?.companyName ||
      data?.company_name ||
      data?.raison_sociale ||
      data?.raisonSociale ||
      ''
    ).trim();

    const firstName = String(
      data?.firstName ||
      data?.first_name ||
      data?.firstname ||
      data?.prenom ||
      ''
    ).trim();

    const lastName = String(
      data?.lastName ||
      data?.last_name ||
      data?.lastname ||
      data?.nom ||
      ''
    ).trim();

    const phoneValue =
      data?.phone ||
      data?.phone_mobile ||
      data?.telephone ||
      null;

    const phone = phoneValue ? String(phoneValue).trim() : null;

    const resolvedFirstName = isSeller ? (firstName || companyName || 'Contact') : firstName;
    const resolvedLastName = isSeller ? (lastName || '') : lastName;

    const taxId = String(
      data?.taxId ||
      data?.tax_id ||
      data?.matricule_fiscal ||
      ''
    ).trim();

    const tradeRegister = String(
      data?.tradeRegister ||
      data?.trade_register ||
      data?.registre_commerce ||
      ''
    ).trim();

    // Ville (gouvernorat) — optionnelle. Normalisée vers la forme canonique ;
    // toute valeur hors des 24 gouvernorats est ignorée (données CRM/Brevo propres).
    const city = normalizeGovernorate(
      data?.city || data?.ville || data?.gouvernorat || data?.governorate || null,
    );

    if (!email) {
      throw new BadRequestException("L'adresse e-mail est obligatoire.");
    }

    // Basic email format check
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      throw new BadRequestException("L'adresse e-mail n'est pas valide.");
    }

    // Téléphone NON requis à l'inscription (règle métier) : il n'est exigé qu'au
    // moment d'enchérir (barrière serveur dans BidsService.create). L'inscription
    // reste possible avec e-mail + mot de passe + nom, sans numéro.

    // SECURITY: enforce password complexity on registration
    validatePasswordComplexity(password);

    if (isSeller) {
      if (!companyName) {
        throw new BadRequestException('La raison sociale est obligatoire pour un compte vendeur.');
      }
    } else {
      if (!resolvedFirstName) {
        throw new BadRequestException('Le prénom est obligatoire.');
      }
      if (!resolvedLastName) {
        throw new BadRequestException('Le nom est obligatoire.');
      }
    }

    const existingUser = await this.usersRepository.findOne({
      where: { email } as any,
    });

    if (existingUser) {
      throw new BadRequestException('Un compte existe déjà avec cette adresse e-mail.');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const user = this.usersRepository.create({
      firstName: resolvedFirstName,
      lastName: resolvedLastName,
      fullName: isSeller
        ? companyName
        : [resolvedFirstName, resolvedLastName].filter(Boolean).join(' '),
      email,
      phone,
      city: city || null,
      // PHASE 7 — préférence linguistique capturée à l'inscription (additif).
      // NULL si absente → repli 'fr' à l'envoi. Normalisée vers fr/ar/en.
      languageCode:
        (data?.languageCode ?? data?.language_code)
          ? normalizeLocale(data.languageCode ?? data.language_code)
          : null,
      sellerPhone: isSeller ? phone : null,
      sellerEmail: isSeller ? email : null,
      passwordHash,
      role: isSeller ? 'seller' : 'buyer',
      accountType: isSeller ? 'seller' : 'buyer',
      companyName: companyName || null,
      taxId: taxId || null,
      tradeRegister: tradeRegister || null,
      sellerValidationStatus: isSeller ? 'validated' : 'not_required',
      status: 'pending_email',
    } as any);

    // Générer un code de validation à 6 chiffres (valable 1 h)
    const verificationCode = String(Math.floor(100000 + Math.random() * 900000));
    const verificationExpires = new Date(Date.now() + 60 * 60 * 1000);
    (user as any).emailVerificationToken = verificationCode;
    (user as any).emailVerificationExpires = verificationExpires;

    let saved: any;
    try {
      saved = await this.usersRepository.save(user as any);
    } catch (e) {
      // Log server-side, never expose DB details to client
      console.error('REGISTER ERROR =', e?.message || e);
      throw new BadRequestException("Impossible de créer le compte. Vérifiez vos informations.");
    }

    // CRM — auto-enrôlement du nouvel inscrit (non bloquant : n'altère jamais l'inscription).
    await this.crm.autoEnroll(saved?.id);

    // CGV — enregistre l'acceptation faite à l'inscription (la case CGV est
    // obligatoire dans le formulaire d'inscription). Sans cela, le nouvel
    // inscrit apparaissait « CGV non acceptées » dans l'admin tant qu'il
    // n'avait pas (re)accepté via le modal post-login. Non bloquant.
    try {
      await this.cgvService.recordAcceptance(
        saved?.id,
        isSeller ? 'seller' : 'buyer',
        (ip || null) as any,
      );
    } catch (err) {
      console.error('CGV acceptance (register) failed:', (err as any)?.message);
    }

    // G1.0 — Événement Growth (SHADOW, fire-and-forget)
    emitGrowth(this.eventEmitter, 'user.registered', { userId: saved?.id, role: isSeller ? 'seller' : 'buyer' }, saved?.id ?? null);

    const displayName = isSeller
      ? (companyName || email)
      : ([resolvedFirstName, resolvedLastName].filter(Boolean).join(' ') || email);

    this.emailService.sendAccountValidationEmail({
      email,
      name: displayName,
      code: verificationCode,
      lang: (saved as any)?.languageCode ?? null,
    }).catch((err) => console.error('Validation email failed:', err?.message));

    return {
      success: true,
      message: isSeller
        ? 'Compte vendeur créé. Vérifiez votre email pour activer votre compte.'
        : 'Compte créé. Vérifiez votre email pour activer votre compte.',
      pendingEmailVerification: true,
    };
  }

  async verifyEmail(token: string): Promise<{ token: string; user: any }> {
    if (!token || typeof token !== 'string' || token.length < 32) {
      throw new BadRequestException('Lien de validation invalide.');
    }

    const user = await this.usersRepository.findOne({
      where: { emailVerificationToken: token } as any,
    });

    if (!user) {
      throw new BadRequestException('Lien de validation invalide ou déjà utilisé.');
    }

    if (user.emailVerificationExpires && new Date() > new Date(user.emailVerificationExpires)) {
      throw new BadRequestException('Lien de validation expiré. Contactez le support pour renvoyer un email.');
    }

    await this.usersRepository.update((user as any).id, {
      status: 'active',
      isEmailVerified: true,
      emailVerificationToken: null,
      emailVerificationExpires: null,
    } as any);

    const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
    const payload = {
      sub: (user as any).id,
      email: user.email,
      role: normalizeRole(user.role),
      status: 'active',
      first_name: user.firstName || null,
      last_name: user.lastName || null,
      full_name: fullName,
    };

    const jwtToken = await this.jwtService.signAsync(payload);
    // G1.0 — Événement Growth (SHADOW, fire-and-forget)
    emitGrowth(this.eventEmitter, 'user.email_verified', { userId: (user as any).id, via: 'link' }, (user as any).id ?? null);
    return { token: jwtToken, user: payload };
  }

  async forgotPassword(email: string): Promise<{ success: boolean }> {
    if (!email || typeof email !== 'string') return { success: true };

    const normalizedEmail = email.toLowerCase().trim();

    // SECURITY: basic email format check before DB query
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(normalizedEmail)) return { success: true };

    const user = await this.usersRepository.findOne({
      where: { email: normalizedEmail } as any,
    });

    // SECURITY: always return success to prevent email enumeration
    if (!user) return { success: true };

    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1h

    await this.usersRepository.update((user as any).id, {
      passwordResetToken: resetToken,
      passwordResetExpires: resetExpires,
    } as any);

    const displayName = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email;
    this.emailService.sendPasswordResetEmail({
      email: user.email,
      name: displayName,
      token: resetToken,
      lang: (user as any)?.languageCode ?? null,
    }).catch((err) => console.error('Password reset email failed:', err?.message));

    return { success: true };
  }

  async resetPassword(token: string, password: string): Promise<{ success: boolean }> {
    if (!token || typeof token !== 'string' || token.length < 32) {
      throw new BadRequestException('Lien de réinitialisation invalide.');
    }

    // SECURITY: enforce complexity on password reset too
    validatePasswordComplexity(password);

    const user = await this.usersRepository.findOne({
      where: { passwordResetToken: token } as any,
    });

    if (!user) {
      throw new BadRequestException('Lien de réinitialisation invalide ou déjà utilisé.');
    }

    if (user.passwordResetExpires && new Date() > new Date(user.passwordResetExpires)) {
      throw new BadRequestException('Lien expiré. Veuillez refaire une demande de réinitialisation.');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    // Accès via le lien reçu par e-mail ⇒ propriété de l'adresse prouvée → e-mail vérifié.
    const patch: any = {
      passwordHash,
      passwordResetToken: null,
      passwordResetExpires: null,
      isEmailVerified: true,
    };
    // ACTIVATION d'un compte PROVISIONNÉ (lead importé, status 'pending_email') :
    // il devient actif en définissant son mot de passe. On ne réactive JAMAIS un
    // compte suspendu/banni par ce biais → uniquement la transition pending_email → active.
    if (String((user as any).status || '') === 'pending_email') {
      patch.status = 'active';
    }

    await this.usersRepository.update((user as any).id, patch);

    return { success: true };
  }

  /** Vérification du code à 6 chiffres envoyé par email */
  async verifyEmailCode(email: string, code: string): Promise<{ token: string; user: any }> {
    const normalizedEmail = String(email || '').toLowerCase().trim();
    if (!normalizedEmail || !code) {
      throw new BadRequestException('Email et code obligatoires.');
    }

    const user = await this.usersRepository.findOne({
      where: { email: normalizedEmail } as any,
    });

    // Accepte la vérification pour TOUT compte non vérifié (pending_email OU actif jamais
    // vérifié) — cohérent avec resendVerificationCode. Rejeté seulement si déjà vérifié.
    if (!user || (user as any).isEmailVerified === true) {
      throw new BadRequestException('Compte introuvable ou déjà validé.');
    }

    const storedCode = (user as any).emailVerificationToken;
    const expires   = (user as any).emailVerificationExpires;

    if (!storedCode || String(storedCode).trim() !== String(code).trim()) {
      throw new BadRequestException('Code invalide. Vérifiez le code reçu par email.');
    }

    if (expires && new Date() > new Date(expires)) {
      throw new BadRequestException('Code expiré. Reconnectez-vous pour en recevoir un nouveau.');
    }

    await this.usersRepository.update((user as any).id, {
      status: 'active',
      isEmailVerified: true,
      emailVerificationToken: null,
      emailVerificationExpires: null,
    } as any);

    await this.usersService.updateLastLogin((user as any).id);

    const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
    const payload = {
      sub: (user as any).id,
      email: user.email,
      role: normalizeRole(user.role),
      status: 'active',
      first_name: user.firstName || null,
      last_name: user.lastName || null,
      full_name: fullName,
    };

    const jwtToken = await this.jwtService.signAsync(payload);
    // G1.0 — Événement Growth (SHADOW, fire-and-forget)
    emitGrowth(this.eventEmitter, 'user.email_verified', { userId: (user as any).id, via: 'code' }, (user as any).id ?? null);
    (user as any).status = 'active';
    // Auth-Pro Sprint 1 — complétion additive.
    return { token: jwtToken, user: payload, ...(await this.completionFor(user)) };
  }

  /** Renvoyer un nouveau code de validation */
  async resendVerificationCode(email: string): Promise<{ success: boolean }> {
    const normalizedEmail = String(email || '').toLowerCase().trim();
    if (!normalizedEmail) return { success: true };

    const user = await this.usersRepository.findOne({
      where: { email: normalizedEmail } as any,
    });

    // Toujours retourner success pour éviter l'énumération d'emails.
    // Renvoi possible pour TOUT compte non vérifié (pending_email OU actif jamais vérifié :
    // anciens comptes / OAuth n'ayant pas posé le flag) — sinon ces comptes ne peuvent jamais
    // recevoir de code et restent bloqués (inscription à une vente refusée).
    if (!user || (user as any).isEmailVerified === true) {
      return { success: true };
    }
    // Un compte actif non vérifié qui redemande un code repasse en attente de vérification
    // n'est PAS nécessaire ; on lui envoie simplement un nouveau code (statut inchangé).

    const verificationCode = String(Math.floor(100000 + Math.random() * 900000));
    const verificationExpires = new Date(Date.now() + 60 * 60 * 1000);

    await this.usersRepository.update((user as any).id, {
      emailVerificationToken: verificationCode,
      emailVerificationExpires: verificationExpires,
    } as any);

    const displayName = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email;
    this.emailService.sendAccountValidationEmail({
      email: user.email,
      name: displayName,
      code: verificationCode,
      lang: (user as any)?.languageCode ?? null,
    }).catch(err => console.error('Resend code failed:', err?.message));

    return { success: true };
  }

  async googleLogin(credential: string, ip?: string) {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      throw new BadRequestException('Google OAuth non configuré sur ce serveur.');
    }

    const client = new OAuth2Client(clientId);
    let payload: any;

    try {
      const ticket = await client.verifyIdToken({
        idToken: credential,
        audience: clientId,
      });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('Token Google invalide ou expiré.');
    }

    if (!payload?.email) {
      throw new UnauthorizedException("Impossible de récupérer l'adresse e-mail depuis Google.");
    }

    // SECURITY: only accept email_verified accounts from Google
    if (payload.email_verified === false) {
      throw new UnauthorizedException("L'adresse e-mail Google n'est pas vérifiée.");
    }

    const email = String(payload.email).trim().toLowerCase();
    let user = await this.usersService.findByEmail(email);
    let isNewOAuthUser = false;

    if (user) {
      const currentStatus = String(user.status || '').toLowerCase();

      // Si le compte existe mais est en attente de validation email,
      // Google a déjà vérifié l'adresse → activer le compte directement
      if (currentStatus === 'pending_email') {
        await this.usersRepository.update((user as any).id, {
          status: 'active',
          isEmailVerified: true,
          emailVerificationToken: null,
          emailVerificationExpires: null,
        } as any);
        (user as any).status = 'active';
        (user as any).isEmailVerified = true;
      } else if (currentStatus !== 'active') {
        throw new ForbiddenException('Compte non actif. Veuillez contacter le support.');
      } else if (!(user as any).isEmailVerified) {
        // Compte ACTIF mais e-mail jamais vérifié (ancien compte / flag non posé) : Google a
        // déjà vérifié l'adresse (email_verified contrôlé plus haut) → marquer comme vérifié,
        // sinon l'utilisateur reste bloqué (inscription à une vente refusée, renvoi impossible).
        await this.usersRepository.update((user as any).id, {
          isEmailVerified: true,
          emailVerificationToken: null,
          emailVerificationExpires: null,
        } as any);
        (user as any).isEmailVerified = true;
      }
    } else {
      const firstName = String(payload.given_name || payload.name || 'Utilisateur').trim();
      const lastName = String(payload.family_name || '').trim();
      const randomPassword = crypto.randomBytes(32).toString('hex');
      const passwordHash = await bcrypt.hash(randomPassword, BCRYPT_ROUNDS);

      const newUser = this.usersRepository.create({
        email,
        passwordHash,
        firstName: firstName || null,
        lastName: lastName || null,
        role: 'buyer',
        status: 'active',
        isEmailVerified: true,
      } as any);

      user = (await this.usersRepository.save(newUser)) as unknown as User;
      isNewOAuthUser = true;

      // CGV — inscription Google : enregistre l'acceptation (le bouton social vaut
      // consentement, cf. mention CGV affichée à côté). Aligne l'OAuth sur le
      // formulaire email, sinon le compte reste « CGV non acceptées ». Non bloquant.
      try {
        await this.cgvService.recordAcceptance(
          (user as User).id,
          'buyer',
          (ip || null) as any,
        );
      } catch (err) {
        console.error('CGV acceptance (google) failed:', (err as any)?.message);
      }
    }

    await this.usersService.updateLastLogin((user as User).id);

    const u = user as User;
    const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
    const jwtPayload = {
      sub: u.id,
      email: u.email,
      role: normalizeRole(u.role),
      status: String(u.status),
      first_name: u.firstName || null,
      last_name: u.lastName || null,
      full_name: fullName,
    };

    // SPRINT 4.6 (gated) — OAuth ne contourne plus le MFA des rôles critiques.
    // OFF par défaut (MFA_LOGIN_ENFORCEMENT non posé) → comportement OAuth inchangé.
    // Quand ON : admin/huissier passe par le challenge MFA (partial token) au lieu
    // d'un token complet direct. Le partial token n'est PAS un credential Bearer
    // (rejeté par JwtStrategy depuis S4.5) ; il sert au flux verify-mfa (body).
    if (mfaLoginEnforcementEnabled() && roleRequiresMfa(u.role)) {
      const partialToken = await this.jwtService.signAsync(
        { sub: u.id, email: u.email, role: normalizeRole(u.role), mfa_pending: true },
        { expiresIn: '10m' },
      );
      const mfaEnabled = await this.mfaService.isMfaEnabled(u.id);
      return mfaEnabled
        ? { mfa_required: true, partial_token: partialToken }
        : { mfa_setup_required: true, partial_token: partialToken };
    }

    const token = await this.jwtService.signAsync(jwtPayload);

    // Nouveau compte OAuth ou compte sans téléphone → profil à compléter
    // Auth-Pro Sprint 1 — état de complétion complet (source serveur), additif.
    // `isNewOAuthUser` reste utile pour la CGV ci-dessus ; la complétion est calculée
    // par le helper pur (profil + téléphone + CGU + statut).
    void isNewOAuthUser;
    return { token, user: jwtPayload, ...(await this.completionFor(u)) };
  }

  async facebookLogin(accessToken: string, ip?: string) {
    const appId = process.env.FACEBOOK_APP_ID;
    const appSecret = process.env.FACEBOOK_APP_SECRET;

    if (!appId) {
      throw new BadRequestException('Facebook OAuth non configuré sur ce serveur.');
    }

    // SECURITY: always validate the token against our app.
    // If FACEBOOK_APP_SECRET is missing in production, refuse to proceed.
    if (!appSecret) {
      const env = process.env.NODE_ENV || 'development';
      if (['production', 'prod'].includes(env)) {
        throw new BadRequestException(
          'Facebook OAuth mal configuré côté serveur. Contactez le support.',
        );
      }
      // In development, log a warning but continue
      console.warn('[Security] WARNING: FACEBOOK_APP_SECRET not set — token validation skipped (dev only)');
    } else {
      // Verify the token belongs to our app via Facebook debug endpoint
      const debugUrl = `https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(`${appId}|${appSecret}`)}`;
      let debugData: any;
      try {
        const debugRes = await fetch(debugUrl);
        debugData = await debugRes.json();
      } catch {
        throw new UnauthorizedException('Impossible de valider le token Facebook.');
      }
      if (!debugData?.data?.is_valid || String(debugData.data.app_id) !== String(appId)) {
        throw new UnauthorizedException('Token Facebook invalide ou non autorisé pour cette application.');
      }
    }

    // Fetch user info from Graph API
    const graphUrl = `https://graph.facebook.com/me?fields=id,email,first_name,last_name,name&access_token=${encodeURIComponent(accessToken)}`;
    const graphRes = await fetch(graphUrl);
    const profile: any = await graphRes.json();

    if (!graphRes.ok || profile.error) {
      throw new UnauthorizedException('Impossible de récupérer les informations depuis Facebook.');
    }

    if (!profile.email) {
      throw new BadRequestException(
        "Votre compte Facebook ne partage pas d'adresse e-mail. Veuillez autoriser l'accès à votre e-mail ou créer un compte manuellement.",
      );
    }

    const email = String(profile.email).trim().toLowerCase();
    let user = await this.usersService.findByEmail(email);
    let isNewOAuthUser = false;

    if (user) {
      const currentStatus = String(user.status || '').toLowerCase();

      // Si le compte existe mais est en attente de validation email,
      // Facebook a déjà vérifié l'adresse → activer le compte directement
      if (currentStatus === 'pending_email') {
        await this.usersRepository.update((user as any).id, {
          status: 'active',
          isEmailVerified: true,
          emailVerificationToken: null,
          emailVerificationExpires: null,
        } as any);
        (user as any).status = 'active';
        (user as any).isEmailVerified = true;
      } else if (currentStatus !== 'active') {
        throw new ForbiddenException('Compte non actif. Veuillez contacter le support.');
      }
    } else {
      const firstName = String(profile.first_name || profile.name || 'Utilisateur').trim();
      const lastName = String(profile.last_name || '').trim();
      const randomPassword = crypto.randomBytes(32).toString('hex');
      const passwordHash = await bcrypt.hash(randomPassword, BCRYPT_ROUNDS);

      const newUser = this.usersRepository.create({
        email,
        passwordHash,
        firstName: firstName || null,
        lastName: lastName || null,
        role: 'buyer',
        status: 'active',
        isEmailVerified: true,
      } as any);

      user = (await this.usersRepository.save(newUser)) as unknown as User;
      isNewOAuthUser = true;

      // CGV — inscription Facebook : enregistre l'acceptation (le bouton social vaut
      // consentement, cf. mention CGV affichée à côté). Aligne l'OAuth sur le
      // formulaire email, sinon le compte reste « CGV non acceptées ». Non bloquant.
      try {
        await this.cgvService.recordAcceptance(
          (user as User).id,
          'buyer',
          (ip || null) as any,
        );
      } catch (err) {
        console.error('CGV acceptance (facebook) failed:', (err as any)?.message);
      }
    }

    await this.usersService.updateLastLogin((user as User).id);

    const u = user as User;
    const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
    const jwtPayload = {
      sub: u.id,
      email: u.email,
      role: normalizeRole(u.role),
      status: String(u.status),
      first_name: u.firstName || null,
      last_name: u.lastName || null,
      full_name: fullName,
    };

    // SPRINT 4.6 (gated) — OAuth ne contourne plus le MFA des rôles critiques.
    // OFF par défaut (MFA_LOGIN_ENFORCEMENT non posé) → comportement OAuth inchangé.
    // Quand ON : admin/huissier passe par le challenge MFA (partial token) au lieu
    // d'un token complet direct. Le partial token n'est PAS un credential Bearer
    // (rejeté par JwtStrategy depuis S4.5) ; il sert au flux verify-mfa (body).
    if (mfaLoginEnforcementEnabled() && roleRequiresMfa(u.role)) {
      const partialToken = await this.jwtService.signAsync(
        { sub: u.id, email: u.email, role: normalizeRole(u.role), mfa_pending: true },
        { expiresIn: '10m' },
      );
      const mfaEnabled = await this.mfaService.isMfaEnabled(u.id);
      return mfaEnabled
        ? { mfa_required: true, partial_token: partialToken }
        : { mfa_setup_required: true, partial_token: partialToken };
    }

    const token = await this.jwtService.signAsync(jwtPayload);

    // Nouveau compte OAuth ou compte sans téléphone → profil à compléter
    // Auth-Pro Sprint 1 — état de complétion complet (source serveur), additif.
    // `isNewOAuthUser` reste utile pour la CGV ci-dessus ; la complétion est calculée
    // par le helper pur (profil + téléphone + CGU + statut).
    void isNewOAuthUser;
    return { token, user: jwtPayload, ...(await this.completionFor(u)) };
  }
}
