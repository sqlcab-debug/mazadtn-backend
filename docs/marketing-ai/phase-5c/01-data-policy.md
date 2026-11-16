# Phase 5C — 01 · Data Policy

## Politique (§5/§47) — pour le futur PREPROD managé
Le PREPROD (une fois créé) pourra utiliser :
- **fixtures** contrôlées, ou
- **données anonymisées autorisées** (pipeline `scripts/anonymize-nonprod.js`), ou
- **jeu synthétique** contrôlé.

**Interdit** : copie brute de PII PROD (§47). Origine des données à documenter à chaque campagne de test.

## Champs jamais présents dans les snapshots (rappel Phase 5)
Aucune PII (email/tél/nom/adresse/IP/visitorId/sessionId/RIB/token/MFA) — garanti par `privacy-guard` + colonnes agrégées uniquement. Aucun label futur (winner/finalBid/payment/commission) — séparation feature/outcome (table `growth_lot_outcome` distincte).

## État actuel
Aucun PREPROD managé → **aucune donnée n'a été chargée** dans un PREPROD dans cette phase. La politique s'appliquera à sa création.
