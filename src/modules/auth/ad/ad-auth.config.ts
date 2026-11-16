/**
 * AD (Active Directory) — configuration d'intégration DEV UNIQUEMENT.
 *
 * Tout est piloté par variables d'environnement. Le flag `AD_DEV_ENABLED`
 * (défaut absent/false) garde le parcours AD complètement inerte en prod /
 * TEST / STAGING : aucun endpoint AD ne fait quoi que ce soit tant qu'il n'est
 * pas explicitement posé à `true` dans l'environnement DEV.
 *
 * Aucun secret ici (le mot de passe AD n'est JAMAIS une config : il est fourni
 * par l'utilisateur à chaque bind, jamais stocké).
 */
export function adDevEnabled(): boolean {
  return process.env.AD_DEV_ENABLED === 'true';
}

export interface AdConfig {
  host: string;        // IP du DC (routable depuis DEV)
  fqdn: string;        // FQDN attendu dans le certificat (validation stricte du nom)
  port: number;        // 636 (LDAPS)
  baseDN: string;      // DC=SQLFM,DC=Prod
  netbios: string;     // SQLFM (pour le bind DOMAIN\sam)
  caCertPath: string;  // ancre TLS (cert public du DC, empreinte 2B23…)
  allowedSam: string;  // pilote : unique compte autorisé (o-miladi)
  emailDomain: string; // domaine e-mail de repli si l'AD n'a pas de mail
}

export function getAdConfig(): AdConfig {
  return {
    host: process.env.AD_LDAP_HOST || '192.168.55.30',
    fqdn: process.env.AD_LDAP_FQDN || 'SQLFMProd.SQLFM.Prod',
    port: parseInt(process.env.AD_LDAP_PORT || '636', 10),
    baseDN: process.env.AD_BASE_DN || 'DC=SQLFM,DC=Prod',
    netbios: process.env.AD_NETBIOS || 'SQLFM',
    caCertPath: process.env.AD_CA_CERT || '/etc/mazadtn/sqlfmprod_ca.pem',
    allowedSam: process.env.AD_DEV_ALLOWED_SAM || 'o-miladi',
    emailDomain: process.env.AD_EMAIL_DOMAIN || 'sqlfm.prod',
  };
}
