# Phase 5C-PROD — 16 · Credential Reauth

## Réalité
Access token TTL **8h**, **pas de refresh**. Horizon opérateur ~**11h**. → réauth humaine obligatoire + shutdown proactif.

## Surveillance (runner)
`--status` expose : credential `VALID/EXPIRING_SOON/INVALID/UNKNOWN`, `expiresAt`, `remainingSeconds` (jamais le token). Heartbeat inclut `credentialState`.

## Procédure de réauth (avant marge de sécurité, cible ~H+6→H+7)
1. Refaire un login admin + MFA via le flux MazadTN existant → nouveau JWT 8h.
2. Réinjecter en mémoire : `export PHASE5C_ADMIN_TOKEN='<nouveau jwt>'` (jamais persisté, jamais en CLI history — préférer un mécanisme d'injection sécurisé).
3. Vérifier `--status` : credential VALID + capacité de mutation READY (GET + probe idempotent autorisé).

## Échec de réauth (§42)
Si aucun nouveau credential avant la marge : le watchdog / le runner effectue un **shutdown proactif** (scheduler OFF + collector OFF) **avant** l'expiration → `SOAK INTERRUPTED / REMEDIATE`. **Jamais** de canary actif avec capacité de mutation INVALID/UNKNOWN (invariant §43).

## MFA
`MfaEnforcementGuard` inchangé. Aucun bypass. La réauth passe par le parcours admin/MFA standard.
