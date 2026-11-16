# INCIDENT PROD MAZADTN — AUDIT SRE (preuves)
Date audit : 2026-08-05 ~19:33 UTC. Auditeur : SRE. Vantage : edge CloudFront CDG55 (Paris).

## VERDICT : SITE OPÉRATIONNEL — CAUSE EXTERNE (résolveur OpenDNS refuse le domaine)
Le site n'est PAS indisponible. L'infra MazadTN est saine et prouvée. Le seul défaut démontré
est côté résolveur public OpenDNS/Cisco Umbrella (rcode REFUSED), externe à MazadTN.

## PREUVES
### Reachability (depuis ce point)
- https://mazadtn.com (apex)  → 301 → https://www.mazadtn.com/ (CloudFront function). TLS OK.
- https://www.mazadtn.com     → 200 OK, HTML réel `<title>MazadTN</title>` (nginx via CloudFront).
- http apex/www               → 301 → https.
- IPv4-only (18.245.199.6)    → 200 · IPv6-only (2600:9000:2664::) → 200.
- 6/6 requêtes = 200, ~0.15–0.20s, aucune intermittence.
- backend https://api.mazadtn.com/health → 200 (0.2s, ALB 15.236.191.9).

### DNS
- Zone Route53 `Z05789641S7N5IVD8QODK` (mazadtn.com), publique.
- apex + www : A ET AAAA en ALIAS → d3vswj7rha56hq.cloudfront.net.
- 4 NS autoritatifs (awsdns 49/58/22/60) répondent tous, cohérents : A=18.245.199.x, AAAA=2600:9000:2664::.
- Résolveurs : Google/Cloudflare/Quad9 → OK (A+AAAA). **OpenDNS (208.67.222.222) → « Query refused » (REFUSED), reproductible ×2 (A+AAAA, apex+www).**
- DNSSEC : désactivé (pas de DNSKEY) → aucun risque SERVFAIL de validation.
- CAA : absent (permissif). TXT brevo présent.

### CloudFront
- Distribution `E2HYH692MTPULH` : Enabled=true, Status=Deployed.
- Aliases : mazadtn.com, www.mazadtn.com, admin.mazadtn.com. Domain d3vswj7rha56hq.cloudfront.net.

### ACM / TLS
- Cert `d985cf72-...` (us-east-1) : ISSUED, SAN = mazadtn.com + *.mazadtn.com (wildcard), inUseBy=1 (CloudFront), renewal ELIGIBLE, notAfter **2026-10-31**.
- openssl : CN=mazadtn.com, issuer Amazon RSA 2048 M04, valide 16/04→30/10/2026. Handshake OK (ssl_verify=0).

### Origines (ECS)
- mazadtn-prod-frontend : desired=1 running=1 pending=0 rollout COMPLETED.
- mazadtn-prod-backend  : desired=1 running=1 pending=0 rollout COMPLETED.
- X-Cache « Miss from cloudfront » sur www → origine atteinte et 200 (origine vivante).

## CAUSE RACINE (démontrée)
Résolution DNS refusée par au moins un résolveur public majeur — **OpenDNS/Cisco Umbrella
répond REFUSED pour mazadtn.com** (constant), alors que Google/Cloudflare/Quad9 et les 4 NS
Route53 résolvent correctement. Une sonde de monitoring qui résout via OpenDNS (ou un résolveur
adossé à Umbrella) n'obtient AUCUNE IP → tous les contrôles aval (HTTP/HTTPS/TLS/contenu)
échouent en cascade → symptôme « impossible de confirmer HTTP/HTTPS/TLS/DNS/homepage ».
Preuve : `nslookup mazadtn.com 208.67.222.222` → « Query refused ».

## CORRECTION
Aucune modification appliquée : rien n'est cassé côté MazadTN, et le refus OpenDNS n'est PAS
corrigible par une action d'infra AWS sûre/réversible. Remédiation (externe) :
1. Demander la reclassification/déblocage de mazadtn.com auprès de Cisco Umbrella/OpenDNS
   (https://domain.opendns.com ou support Umbrella).
2. Configurer le monitoring pour résoudre via un résolveur fonctionnel (Google 8.8.8.8 /
   Cloudflare 1.1.1.1 / Quad9 9.9.9.9 / Route53 Resolver) ou directement contre les NS Route53.
3. (Optionnel) vérifier auprès du fournisseur de monitoring quel résolveur il utilise.

## NON-RÉGRESSION
Aucun composant modifié → Workflow Audit / Security V1 / MFA / Turnstile / Anti-Collusion /
Admin / Huissier / Superviseur : inchangés.

## ROLLBACK
Sans objet (aucune modification effectuée).
