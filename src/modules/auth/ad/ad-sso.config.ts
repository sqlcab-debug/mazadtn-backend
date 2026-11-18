/**
 * SSO Windows (Kerberos/SPNEGO) — DEV UNIQUEMENT. Logique de DÉCISION pure et testable,
 * sans dépendance NestJS/LDAP (le service injecte le résultat du lookup LDAP).
 *
 * Modèle : l'authentification est faite par le proxy de confiance (nginx + Kerberos) ;
 * ici on (1) refuse si l'identité ne vient pas du proxy (secret partagé), (2) exige un
 * compte ACTIF, (3) applique un mapping EXPLICITE groupe → rôle. Le rôle de session est
 * TOUJOURS celui du mapping : un compte applicatif déjà privilégié NE PEUT PAS obtenir
 * une session admin via le mapping buyer.
 */
export type SsoRole = 'buyer' | 'admin';
export type SsoErrorKind = 'proxy' | 'principal' | 'notfound' | 'disabled' | 'nogroup';

export class SsoAuthError extends Error {
  constructor(public readonly kind: SsoErrorKind, message: string) {
    super(message);
    this.name = 'SsoAuthError';
  }
}

export interface SsoConfig {
  trustedSecret: string;   // secret partagé nginx<->backend (jamais exposé au client)
  jwtTtl: string;          // durée du JWT SSO (ex. '15m')
  lookupBind: string;      // bind du compte de service pour la recherche LDAP (ex. SQLFM\svc_mazad_http)
  lookupPw: string;        // mot de passe du compte de service (jamais journalisé)
  buyerGroup: string;      // CN du groupe -> buyer
  adminGroup: string;      // CN du groupe -> admin (VIDE par défaut : aucun admin par SSO sans approbation)
}

/** Résultat minimal d'un lookup LDAP (fourni par le service ; `null` = compte introuvable). */
export interface SsoLookup {
  enabled: boolean;
  memberOf: string[];
  objectGuid: string;
  mail?: string | null;
  upn?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

export function adSsoEnabled(): boolean {
  return process.env.AD_SSO_ENABLED === 'true';
}

export function getSsoConfig(): SsoConfig {
  return {
    trustedSecret: process.env.AD_SSO_TRUSTED_SECRET || '',
    jwtTtl: process.env.AD_SSO_JWT_TTL || '15m',
    lookupBind: process.env.AD_DEV_LOOKUP_BIND || '',
    lookupPw: process.env.AD_DEV_LOOKUP_PW || '',
    buyerGroup: (process.env.AD_SSO_BUYER_GROUP || process.env.AD_DEV_ALLOWED_GROUP || 'MZ-DEV-01').trim(),
    adminGroup: (process.env.AD_SSO_ADMIN_GROUP || '').trim(),
  };
}

/** Extrait le sAMAccountName d'un principal `user@REALM`, `DOMAIN\user` ou `user`. */
export function extractSam(principal: string): string | null {
  const p = String(principal || '').trim();
  if (!p) return null;
  let s = p;
  if (s.includes('@')) s = s.split('@')[0];
  if (s.includes('\\')) s = s.split('\\').pop() as string;
  s = s.trim();
  // sAMAccountName n'autorise pas ces caractères — défense contre l'injection.
  if (!s || /["\/\[\]:;|=+*?<>@\\,\s]/.test(s)) return null;
  return s;
}

/** Mapping EXPLICITE groupe (CN, membership directe) → rôle. Admin uniquement si groupe admin configuré. */
export function mapGroupsToRole(memberOf: string[] | undefined, cfg: SsoConfig): SsoRole | null {
  const dns = (Array.isArray(memberOf) ? memberOf : []).map((d) => String(d).toLowerCase());
  const inGroup = (cn: string) => !!cn && dns.some((d) => d.startsWith(`cn=${cn.toLowerCase()},`));
  if (cfg.adminGroup && inGroup(cfg.adminGroup)) return 'admin';
  if (cfg.buyerGroup && inGroup(cfg.buyerGroup)) return 'buyer';
  return null;
}

/**
 * Décision de session SSO (PURE). Refuse si l'identité ne vient pas du proxy de confiance,
 * si le compte est introuvable/désactivé, ou hors des groupes autorisés. Retourne le sam +
 * le rôle DU MAPPING (jamais le rôle applicatif stocké).
 */
export function decideSsoSession(
  ssoUser: string | undefined,
  ssoSecret: string | undefined,
  cfg: SsoConfig,
  lookup: SsoLookup | null,
): { sam: string; role: SsoRole } {
  if (!cfg.trustedSecret || ssoSecret !== cfg.trustedSecret) {
    throw new SsoAuthError('proxy', 'Identité SSO non fournie par le proxy de confiance.');
  }
  const sam = extractSam(ssoUser || '');
  if (!sam) throw new SsoAuthError('principal', 'Principal SSO invalide.');
  if (!lookup) throw new SsoAuthError('notfound', 'Compte AD introuvable.');
  if (!lookup.enabled) throw new SsoAuthError('disabled', 'Compte AD désactivé.');
  const role = mapGroupsToRole(lookup.memberOf, cfg);
  if (!role) throw new SsoAuthError('nogroup', 'Aucun groupe autorisé.');
  return { sam, role };
}
