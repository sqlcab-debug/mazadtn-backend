import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import * as fs from 'fs';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';
import { Client } from 'ldapts';
import { User } from '../../users/entities/user.entity';
import { UsersService } from '../../users/users.service';
import { normalizeRole } from '../../../common/auth/role-aliases';
import { adDevEnabled, getAdConfig } from './ad-auth.config';
import { guidToString, sidToString } from './ad-identifiers.util';

const BCRYPT_ROUNDS = 12;
const ADMIN_ROLES = ['admin', 'super_admin', 'superadmin', 'administrator'];

/**
 * AD AUTH — DEV UNIQUEMENT.
 *
 * Authentifie un utilisateur AD par bind LDAPS (TLS strict), le lie à un compte
 * MazadTN standard via son objectGUID (identifiant stable), et émet la session
 * JWT MazadTN habituelle. Le mot de passe AD n'est JAMAIS stocké ni journalisé.
 */
@Injectable()
export class AdAuthService {
  private tableReady = false;

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  private async ensureAdIdentitiesTable(): Promise<void> {
    if (this.tableReady) return;
    // DEV : table de liaison dédiée (ne touche pas l'entité User / le schéma prod).
    await this.usersRepository.manager.query(`
      CREATE TABLE IF NOT EXISTS mazadtn.ad_identities (
        object_guid   text PRIMARY KEY,
        user_id       uuid NOT NULL,
        upn           text,
        sam           text,
        mail          text,
        object_sid    text,
        created_at    timestamptz NOT NULL DEFAULT now(),
        last_login_at timestamptz
      )`);
    // Unicité : un compte MazadTN ne peut être lié qu'à UNE identité AD (et inversement via la PK).
    await this.usersRepository.manager.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS ad_identities_user_uniq ON mazadtn.ad_identities(user_id)`,
    );
    this.tableReady = true;
  }

  async adLogin(username: string, password: string, _ip?: string) {
    // #10 — inerte tant que le flag DEV n'est pas posé.
    if (!adDevEnabled()) {
      throw new ForbiddenException('Authentification AD désactivée.');
    }
    const cfg = getAdConfig();
    const sam = String(username || '').trim();
    if (!sam || !password) {
      throw new BadRequestException('Identifiant et mot de passe requis.');
    }
    // #9 — autorisation : allowlist de sAMAccountName (insensible à la casse) et/ou
    // appartenance à un groupe AD. L'allowlist est vérifiable AVANT le bind ; le groupe
    // n'est connu qu'APRÈS le bind (via memberOf), donc son contrôle est déporté plus bas.
    const inSamList = cfg.allowedSams.includes(sam.toLowerCase());
    if (!cfg.allowedGroup && !inSamList) {
      throw new ForbiddenException('Compte AD non autorisé pour ce pilote.');
    }

    // Ancre TLS (cert public du DC). Absente → on refuse (jamais de contournement).
    let ca: Buffer;
    try {
      ca = fs.readFileSync(cfg.caCertPath);
    } catch {
      throw new ServiceUnavailableException('Ancre TLS AD (CA) introuvable.');
    }

    // #2 — LDAPS strict : chaîne validée (ca) + nom validé (servername=FQDN) même en se
    // connectant par IP ; jamais de rejectUnauthorized=false.
    const client = new Client({
      url: `ldaps://${cfg.host}:${cfg.port}`,
      timeout: 10000,
      connectTimeout: 10000,
      tlsOptions: {
        ca: [ca],
        rejectUnauthorized: true,
        servername: cfg.fqdn,
        minVersion: 'TLSv1.2',
      },
    });

    const bindId = `${cfg.netbios}\\${sam}`;
    let entry: any;
    try {
      // Authentification = bind avec le mot de passe de l'utilisateur. Jamais stocké/loggé.
      await client.bind(bindId, password);
      const { searchEntries } = await client.search(cfg.baseDN, {
        scope: 'sub',
        filter: `(sAMAccountName=${sam})`,
        attributes: [
          'objectGUID', 'objectSid', 'userPrincipalName', 'mail',
          'displayName', 'givenName', 'sn', 'userAccountControl', 'memberOf',
        ],
        explicitBufferAttributes: ['objectGUID', 'objectSid'],
      });
      entry = searchEntries[0];
    } catch {
      // Ne pas divulguer la cause exacte (énumération) ; ne jamais logguer le mot de passe.
      throw new UnauthorizedException('Authentification AD échouée.');
    } finally {
      try { await client.unbind(); } catch { /* best-effort */ }
    }

    if (!entry || !entry.objectGUID) {
      throw new UnauthorizedException('Compte AD introuvable après authentification.');
    }

    // #9bis — si un groupe AD est configuré, autoriser tout membre DIRECT de ce groupe
    // (rôle applicatif buyer pour les nouveaux comptes, cf. #8). Match insensible à la
    // casse sur le CN du DN présent dans memberOf. L'allowlist reste une voie alternative.
    if (cfg.allowedGroup) {
      const memberOf = Array.isArray(entry.memberOf)
        ? entry.memberOf
        : (entry.memberOf ? [entry.memberOf] : []);
      const prefix = `cn=${cfg.allowedGroup.toLowerCase()},`;
      const inGroup = memberOf.some(
        (dn: any) => String(dn).toLowerCase().startsWith(prefix),
      );
      if (!inSamList && !inGroup) {
        throw new ForbiddenException('Compte AD non autorisé pour ce pilote.');
      }
    }

    const uac = parseInt(String(entry.userAccountControl || '0'), 10);
    if (uac & 0x2) {
      throw new ForbiddenException('Compte AD désactivé.');
    }

    const objectGuid = guidToString(entry.objectGUID as Buffer);
    const objectSid = entry.objectSid ? sidToString(entry.objectSid as Buffer) : null;
    const upn = entry.userPrincipalName ? String(entry.userPrincipalName) : null;
    const mail = entry.mail ? String(entry.mail).trim().toLowerCase() : null;
    const displayName = entry.displayName ? String(entry.displayName) : null;
    const firstName = entry.givenName
      ? String(entry.givenName)
      : displayName ? displayName.split(' ')[0] : sam;
    const lastName = entry.sn ? String(entry.sn) : null;

    await this.ensureAdIdentitiesTable();

    // #3/#4 — liaison stable par objectGUID.
    const existing = await this.usersRepository.manager.query(
      `SELECT user_id FROM mazadtn.ad_identities WHERE object_guid = $1 LIMIT 1`,
      [objectGuid],
    );
    let user: User | null = null;
    if (existing && existing.length) {
      user = (await this.usersService.findById(existing[0].user_id)) as unknown as User;
    }

    if (!user) {
      // #5/#6 — JAMAIS d'association auto sur la seule correspondance d'e-mail.
      const emailForAccount = mail || (upn ? upn.toLowerCase() : `${sam}@${cfg.emailDomain}`);
      const collision = await this.usersService.findByEmail(emailForAccount);
      if (collision) {
        throw new ForbiddenException(
          'Un compte MazadTN existe déjà avec cet e-mail. Association manuelle requise (preuve de contrôle du compte).',
        );
      }
      const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), BCRYPT_ROUNDS);
      const created = this.usersRepository.create({
        email: emailForAccount,
        passwordHash,                 // aléatoire : le login classique reste inutilisable sur ce compte
        firstName: firstName || null,
        lastName: lastName || null,
        role: 'buyer',                // #8 — jamais admin
        status: 'active',
        isEmailVerified: true,
      } as any);
      user = (await this.usersRepository.save(created)) as unknown as User;

      await this.usersRepository.manager.query(
        `INSERT INTO mazadtn.ad_identities (object_guid, user_id, upn, sam, mail, object_sid)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (object_guid)
         DO UPDATE SET user_id = EXCLUDED.user_id, last_login_at = now()`,
        [objectGuid, (user as any).id, upn, sam, mail, objectSid],
      );
    } else {
      await this.usersRepository.manager.query(
        `UPDATE mazadtn.ad_identities SET last_login_at = now() WHERE object_guid = $1`,
        [objectGuid],
      );
    }

    // #8 — par défaut, refuser une liaison AD vers un compte à privilèges.
    // DEV : exception explicite et réversible via AD_DEV_ALLOW_ADMIN=true, réservée
    // aux comptes de l'allow-list (ici o-miladi, déjà filtré plus haut). Ne crée
    // JAMAIS d'admin automatiquement : seul un compte promu manuellement en base
    // peut ouvrir une session admin par AD.
    const allowAdmin = process.env.AD_DEV_ALLOW_ADMIN === 'true';
    if (!allowAdmin && ADMIN_ROLES.includes(String(user.role).toLowerCase())) {
      throw new ForbiddenException('Connexion AD interdite vers un compte à privilèges (pilote).');
    }

    await this.usersService.updateLastLogin((user as any).id);

    // #7 — session MazadTN normale (même JWT que le login classique).
    const u = user as User;
    const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
    const jwtPayload = {
      sub: (u as any).id,
      email: u.email,
      role: normalizeRole(u.role),
      status: String(u.status),
      first_name: u.firstName || null,
      last_name: u.lastName || null,
      full_name: fullName,
      auth_source: 'ad',
    };
    const token = await this.jwtService.signAsync(jwtPayload);

    return {
      token,
      user: jwtPayload,
      ad_identity: { object_guid: objectGuid, object_sid: objectSid, upn, sam, mail },
    };
  }
}
