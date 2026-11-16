# Phase 5C-PROD — 11 · Operator Auth / Control Resilience

## Faits d'authentification (§3) — audités
| Élément | Valeur |
|---|---|
| ACCESS_TOKEN_TTL | **8h** (`JWT_EXPIRES_IN`, défaut `8h`, `auth.module.ts`) |
| REFRESH_SUPPORTED | **NO** (aucun endpoint refresh dans `auth`) |
| REFRESH_TOKEN_TTL | N/A |
| MFA_STATE_IN_ACCESS_TOKEN | MFA au **login** (partiel 10m → vérif → token complet 8h). Le token complet est post-MFA. `MfaEnforcementGuard` vérifie l'**enrôlement MFA du compte** sur les mutations (428 sinon), pas un claim par requête. |
| MFA_SURVIVES_REFRESH | **N/A** (pas de refresh) |

## Horizon de contrôle requis (§4)
preflight + backup + deploy + smoke + DDL + manual capture + gate + enable + 3 cycles (≤90m) + **soak ≥6h** + kill test + 1 intervalle OFF (30m) + re-enable + post-reenable cycle (30m) + finalize + buffer ≈ **~11h**.
`REQUIRED_OPERATOR_CONTROL_HORIZON ≈ 11h` > TTL 8h.

## Conséquence & stratégie (§5/§11/§26/§64)
TTL (8h) < horizon (~11h) et **pas de refresh** ⇒ un seul token NE couvre PAS la fenêtre. Path A (refresh auto) **impossible**. **Path B retenu** : **réauth humaine** (relogin MFA → nouveau token 8h, injecté en mémoire) **+ SHUTDOWN PROACTIF avant expiration**. Invariant garanti : **jamais `CANARY=ACTIF` avec capacité de mutation d'urgence expirée/inconnue**.

## Mécanismes implémentés (`lib/credential-provider.cjs`)
- `credentialState` : VALID / EXPIRING_SOON (< refreshAhead 30m) / INVALID (< buffer 5m ou expiré, §10 clock skew) / UNKNOWN (absent/illisible).
- `canStartCanary` (§29) : bloque si INVALID/UNKNOWN ; bloque si horizon > TTL **sans** réauth armée ; autorise avec réauth armée (path B).
- `shouldProactiveShutdown` (§20/§46, **MANDATORY**) : canary actif + EXPIRING sans credential frais → **shutdown avant expiration** ; INVALID/UNKNOWN → shutdown fail-safe.
- `mutationCapability` (§24) : GET≠preuve ; POST 200→READY ; 401→INVALID ; 403/428→MFA_NOT_SATISFIED. La preuve de capacité de mutation en pré-vol live = probe idempotent (POST valeur courante) — c'est un événement d'audit PROD → réservé à l'opérateur (§25), non fait ici.
- `StaticEnvCredentialProvider` (env `PHASE5C_ADMIN_TOKEN`) + `ReauthCredentialProvider` (mémoire, remplaçable, jamais persisté §31/§41).
- Redaction (§33) : Authorization/Cookie/JWT/refresh jamais loggés ; `safeHttpError` = métadonnées sûres uniquement.

## Intégration orchestrateur
- `--status` (§35) : credential state + expiresAt + remainingSeconds, **jamais le token**.
- Heartbeat (§17) : `credentialState` + `credentialExpiresAt` dans l'état (sans token).
- Watchdog (§18/§19/§20) : kill si heartbeat périmé **OU** shutdown proactif credential.
- Gates (§29/§37) : start/pre-scheduler valident credential + horizon (live).

## MFA préservée (§12/§13) — jamais affaiblie
Aucun retrait de `MfaEnforcementGuard`, aucun bypass Phase5C, aucun endpoint kill non authentifié. Le driver passe par l'API admin standard (RBAC + MFA). Régression MFA/sécurité : **260/260 verts**.

## Preuves (local, horloge injectée — PAS un soak)
Tests `auth-resilience.test.cjs` (11) : états d'expiry, start-gate horizon>TTL, **proactive shutdown avant expiration**, mutationCapability (401/403/428), redaction secrets, reauth memory-only, watchdog {valide→no-kill, expiring→kill proactif, expiré→kill}, status sans token, resume sans token disque. Total opérateur : **35/35**. Dry-run `DRY_RUN_COMPLETE`, **0 mutation/appel PROD**.

## Injection sûre du credential (§32/§58)
Fournir le token via **variable d'environnement** (`PHASE5C_ADMIN_TOKEN`), pas en argument de ligne de commande (évite ps/historique). Jamais commité, jamais dans l'évidence.
