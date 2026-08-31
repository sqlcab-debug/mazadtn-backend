# Phase 4 — 10 · Admin ML Readiness

Frontend : `src/components/admin/growth/MLReadinessPanel.jsx`, `src/lib/mlReadiness/mlReadinessClient.js`.
Onglet : `growth-ml-readiness` (sidebar « ML Readiness », icône `FlaskConical`) — voisin de Decision Center.

## Ce que l'UI affiche (§70/§71) — PAS un dashboard « AI magic »
- **Statut dataset** + score ML readiness /100 + badge (Prêt/Partiel/Non prêt).
- Sample size, labels +/-, historique (jours), attribution %, reconstruction AS-OF (Oui/Non).
- **Blocking issues** (liste rouge) + warnings.
- **Matrice des 5 cas d'usage** avec READY/PARTIAL/NOT_READY (§71).
- **Rule Engine vs ML** + verdict (§72/§73) : « Conserver le Rule Engine » / « Candidat ML prometteur (SHADOW) » / « Données insuffisantes ».

## Ce que l'UI n'a PAS (§74)
**Aucun bouton « Enable ML in production ».** Bandeau permanent : ML OFF · training OFF · inference OFF · shadow OFF. Aucune optimisation/dépense automatique.

## Endpoints consommés (§90) — RBAC admin
`GET /admin/growth/ml/readiness` · `POST …/readiness/recompute` · `GET …/use-cases` · `GET …/registry` · `GET …/evaluations` · `GET …/comparison`. **Aucun** endpoint `/enable-production` (404).

## Honnêteté d'affichage
`mlReadinessClient` conserve **N/A** (jamais 0 fictif) pour attribution/metrics ; `NOT_READY` s'affiche « Non prêt » (jamais « ML ERROR », §110).

## Playwright (§109/§110/§111)
Rendu réel Chromium (logique cliente réelle, interception réseau totale) : NOT_READY affiché clairement, blockers listés, matrice 5 cas (BUDGET/CHANNEL NOT_READY), verdict lisible, **aucun bouton d'activation**, **0 appel externe**.
