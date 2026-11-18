import {
  Injectable,
  ForbiddenException,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Client } from 'ldapts';
import * as fs from 'fs';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';
import { User } from '../../users/entities/user.entity';
import { getAdConfig } from './ad-auth.config';
import { guidToString } from './ad-identifiers.util';
import {
  adSsoEnabled,
  getSsoConfig,
  decideSsoSession,
  SsoAuthError,
  SsoLookup,
} from './ad-sso.config';

const BCRYPT_ROUNDS = 12;

/**
 * SSO Windows (Kerberos/SPNEGO) — DEV UNIQUEMENT. L'identité est authentifiée par le
 * proxy de confiance (nginx + Kerberos) ; ce service VÉRIFIE l'origine (secret partagé),
 * fait un lookup LDAP (compte de service, SANS mot de passe utilisateur), exige un compte
 * ACTIF et un groupe autorisé, puis émet un JWT COURT avec le rôle DU MAPPING (jamais le
 * rôle applicatif stocké ; aucun refresh token).
 */
@Injectable()
export class AdSsoService {
  constructor(
    @InjectRepository(User) private readonly usersRepository: Repository<User>,
    private readonly jwtService: JwtService,
  ) {}

  async login(ssoUser?: string, ssoSecret?: string) {
    if (!adSsoEnabled()) throw new ForbiddenException('SSO désactivé.');
    const cfg = getSsoConfig();

    // 1) Refus si l'identité ne vient pas du proxy de confiance (empêche l'accès direct au
    //    backend et l'injection d'en-tête). Vérifié AVANT tout accès AD.
    if (!cfg.trustedSecret || ssoSecret !== cfg.trustedSecret) {
      throw new UnauthorizedException('Identité SSO non fournie par le proxy de confiance.');
    }
    if (!cfg.lookupBind || !cfg.lookupPw) {
      throw new ServiceUnavailableException('Compte de service LDAP (lookup) non configuré.');
    }

    // 2) Lookup LDAP via le compte de service (lecture seule) — PAS de mot de passe utilisateur.
    const sam = (ssoUser || '').toString();
    const lookup = await this.ldapLookupBySam(sam);

    // 3) Décision PURE (origine + existe + actif + groupe autorisé → rôle du mapping).
    let decision: { sam: string; role: 'buyer' | 'admin' };
    try {
      decision = decideSsoSession(ssoUser, ssoSecret, cfg, lookup);
    } catch (e) {
      if (e instanceof SsoAuthError) {
        if (e.kind === 'disabled' || e.kind === 'nogroup') throw new ForbiddenException(e.message);
        throw new UnauthorizedException(e.message);
      }
      throw e;
    }

    // 4) Liaison stable par objectGUID. Création en 'buyer' uniquement (jamais admin créé
    //    automatiquement). Le rôle de SESSION reste celui du mapping (decision.role).
    const user = await this.linkOrCreateByGuid(lookup as SsoLookup, decision.sam);

    // 5) JWT COURT, rôle = DU MAPPING (pas user.role), sans refresh token.
    const token = await this.jwtService.signAsync(
      {
        sub: (user as any).id,
        email: user.email,
        role: decision.role,
        status: 'active',
        auth_source: 'ad_sso',
      },
      { expiresIn: cfg.jwtTtl } as any,
    );

    return {
      token,
      user: { id: (user as any).id, email: user.email, role: decision.role, auth_source: 'ad_sso' },
    };
  }

  /** Recherche LDAPS (compte de service) : existe + actif + memberOf. `null` si introuvable. */
  private async ldapLookupBySam(sam: string): Promise<SsoLookup | null> {
    const cfg = getAdConfig();
    const sso = getSsoConfig();
    const parsed = (sam.includes('@') ? sam.split('@')[0] : sam).split('\\').pop() || '';
    const clean = parsed.trim();
    if (!clean) return null;

    let ca: Buffer;
    try {
      ca = fs.readFileSync(cfg.caCertPath);
    } catch {
      throw new ServiceUnavailableException('Ancre TLS AD (CA) introuvable.');
    }
    const client = new Client({
      url: `ldaps://${cfg.host}:${cfg.port}`,
      timeout: 10000,
      connectTimeout: 10000,
      tlsOptions: { ca: [ca], rejectUnauthorized: true, servername: cfg.fqdn, minVersion: 'TLSv1.2' },
    });
    try {
      await client.bind(sso.lookupBind, sso.lookupPw);
      const { searchEntries } = await client.search(cfg.baseDN, {
        scope: 'sub',
        filter: `(sAMAccountName=${clean})`,
        attributes: [
          'objectGUID', 'userPrincipalName', 'mail', 'givenName', 'sn',
          'displayName', 'userAccountControl', 'memberOf',
        ],
        explicitBufferAttributes: ['objectGUID'],
      });
      const e = searchEntries[0];
      if (!e || !e.objectGUID) return null;
      const uac = parseInt(String(e.userAccountControl || '0'), 10);
      const memberOf = Array.isArray(e.memberOf)
        ? (e.memberOf as string[])
        : e.memberOf ? [String(e.memberOf)] : [];
      const displayName = e.displayName ? String(e.displayName) : null;
      return {
        enabled: !(uac & 0x2),
        memberOf,
        objectGuid: guidToString(e.objectGUID as Buffer),
        mail: e.mail ? String(e.mail).trim().toLowerCase() : null,
        upn: e.userPrincipalName ? String(e.userPrincipalName) : null,
        firstName: e.givenName ? String(e.givenName) : (displayName ? displayName.split(' ')[0] : clean),
        lastName: e.sn ? String(e.sn) : null,
      };
    } catch {
      // Ne jamais divulguer la cause exacte (énumération) ni journaliser de secret.
      throw new UnauthorizedException('Recherche AD impossible (compte de service).');
    } finally {
      try { await client.unbind(); } catch { /* best-effort */ }
    }
  }

  /** Trouve/relie le compte MazadTN par objectGUID ; crée un compte 'buyer' si nouveau. */
  private async linkOrCreateByGuid(lookup: SsoLookup, sam: string): Promise<User> {
    await this.ensureAdIdentitiesTable();
    const existing = await this.usersRepository.manager.query(
      `SELECT user_id FROM mazadtn.ad_identities WHERE object_guid = $1 LIMIT 1`,
      [lookup.objectGuid],
    );
    if (existing && existing.length) {
      await this.usersRepository.manager.query(
        `UPDATE mazadtn.ad_identities SET last_login_at = now() WHERE object_guid = $1`,
        [lookup.objectGuid],
      );
      const found = await this.usersRepository.findOne({ where: { id: existing[0].user_id } as any });
      if (!found) throw new UnauthorizedException('Compte lié introuvable.');
      return found;
    }
    const email = lookup.mail || (lookup.upn ? lookup.upn.toLowerCase() : `${sam}@${getAdConfig().emailDomain}`);
    const collision = await this.usersRepository.findOne({ where: { email } as any });
    if (collision) {
      throw new ForbiddenException(
        'Un compte MazadTN existe déjà avec cet e-mail. Association manuelle requise.',
      );
    }
    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), BCRYPT_ROUNDS);
    const created = this.usersRepository.create({
      email,
      passwordHash,
      firstName: lookup.firstName || null,
      lastName: lookup.lastName || null,
      role: 'buyer', // #8 — jamais admin créé automatiquement
      status: 'active',
      isEmailVerified: true,
    } as any);
    const user = (await this.usersRepository.save(created)) as unknown as User;
    await this.usersRepository.manager.query(
      `INSERT INTO mazadtn.ad_identities (object_guid, user_id, upn, sam, mail)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (object_guid) DO UPDATE SET user_id = EXCLUDED.user_id, last_login_at = now()`,
      [lookup.objectGuid, (user as any).id, lookup.upn, sam, lookup.mail],
    );
    return user;
  }

  private async ensureAdIdentitiesTable(): Promise<void> {
    await this.usersRepository.manager.query(
      `CREATE TABLE IF NOT EXISTS mazadtn.ad_identities (
         object_guid text PRIMARY KEY,
         user_id uuid NOT NULL,
         upn text, sam text, mail text, object_sid text,
         created_at timestamptz NOT NULL DEFAULT now(),
         last_login_at timestamptz
       )`,
    );
    await this.usersRepository.manager.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS ad_identities_user_uniq ON mazadtn.ad_identities(user_id)`,
    );
  }
}
