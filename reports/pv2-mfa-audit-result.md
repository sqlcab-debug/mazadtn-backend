# PV 2.0 — Audit MFA comptes privilégiés (read-only, prod)

Méthode : ECS run-task one-shot (image prod :431, secrets DB injectés), requête SELECT
uniquement sur `mazadtn.users` + `mazadtn.mfa_secrets`. Aucune écriture. Emails masqués.
Task ARN : …/5090436960fb4b3dbf8aa5aab13b91f2 (exit 0).

| Compte masqué | Rôle | MFA active | Allowlist | Actif | Impact après bascule (retrait patch) | Action recommandée |
|---|---|---|---|---|---|---|
| ad***@mazadtn.tn | admin | ✅ ON | non | actif | Aucun (MFA déjà active) | RAS |
| an***@gmail.com | auctioneer (huissier) | ❌ OFF | non | actif | **BLOQUÉ — HTTP 428 sur actions critiques** | **Enrôler MFA avant déploiement (Option A)** |
| be***@gmail.com | supervisor | ❌ OFF | non | actif | Aucun (rôle hors `MfaEnforcementGuard`) | RAS |
| bi***@gmail.com | supervisor | ❌ OFF | non | actif | Aucun | RAS |
| f0***@mazadtn.com | supervisor | ❌ OFF | non | désactivé | Aucun (inactif + hors guard) | RAS |
| sq***@gmail.com | supervisor | ❌ OFF | non | actif | Aucun | RAS |

Agrégat : admin 1/1 ON · auctioneer 0/1 ON · supervisor 0/4 ON · super_admin 0.

## Conclusion
Rôles soumis au guard = admin/super_admin/bailiff/huissier/auctioneer.
- admin : OK. super_admin : inexistant. supervisors : NON concernés.
- **1 compte huissier (auctioneer) actif SANS MFA** → blocage garanti après retrait du patch.
- L'allowlist démo (`demo@mazadtn.com`) ne couvre AUCUN compte privilégié réel.

## GATE MFA → STOP — MFA NON PRÊTE POUR LE DÉPLOIEMENT
Prérequis : enrôlement TOTP du compte huissier (Option A recommandée) OU allowlist
nominative temporaire approuvée (Option B). Aucune de ces conditions n'est remplie à ce jour.
