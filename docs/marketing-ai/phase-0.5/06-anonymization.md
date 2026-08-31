# Phase 0.5 — 06 — Anonymisation DEV/PREPROD

Script : `scripts/anonymize-nonprod.js` (Node + pg). **Fail-closed, dry-run par défaut.**

## Gardes (testées — exit 2, aucune DB touchée)
1. `NODE_ENV=production` → ABORT.
2. `ANONYMIZE_TARGET_ENV ∉ {dev,preprod}` → ABORT.
3. `ANONYMIZE_CONFIRM != 'yes'` → ABORT.
4. `DB_HOST` contenant `prod` → ABORT (heuristique).

## Usage
```
node scripts/anonymize-nonprod.js                      # DRY-RUN (compte les lignes)
ANONYMIZE_TARGET_ENV=preprod ANONYMIZE_CONFIRM=yes \
  node scripts/anonymize-nonprod.js --apply            # exécution réelle (hors prod)
```

## Transformations (déterministes → jointures préservées)
- `users` : email → `user+<md5(id)>@example.invalid`, téléphones masqués, prénom/nom pseudonymisés, adresse neutralisée, tokens de vérif/reset effacés.
- `sellers` : email/tax_id/manager/adresse pseudonymisés, `tax_card_url` effacé.
- `payments` : winner_email/winner_name pseudonymisés.
- `app_settings` : secrets (SMTP/Twilio/Brevo/Meta/Google/OAuth/webhook/api_key/token/secret) → `__NEUTRALIZED_NONPROD__`.
- **Sinks forcés OFF** : `email.enabled`, `sms.enabled`, `growth.externalCalls.enabled`, `EMAIL_SEND_ENABLED` → `false`.
- `growth_identity_link` → TRUNCATE (reset tracking).

## Garanties
- Déterministe (même id → même valeur) → montants/statuts/dates/FKs **intacts** pour les tests.
- Chaque étape tolérante (table/colonne manquante ignorée).
- **Ne détruit aucune donnée transactionnelle** (seule la PII directe est masquée).

## Reste (hors périmètre exécution ici)
Exécution réelle sur une DB de test non-prod (non disponible dans cet environnement) → à valider en preprod avant usage.
