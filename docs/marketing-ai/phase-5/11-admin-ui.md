# Phase 5 — 11 · Admin UI

Frontend : `MLReadinessPanel.jsx` (section « Collecte de données temporelles »), `mlReadinessClient.js`.

## Emplacement (§44)
Dans **ML Readiness** (Decision Center → ML Readiness → Temporal Data Collection).

## Affiché (§44/§45/§46/§47)
- **Statut de collecte** : `NOT_STARTED / COLLECTING / PARTIAL / SUFFICIENT_FOR_EVALUATION` (badge). Jamais SUFFICIENT juste parce que le scheduler tourne (§45).
- Premier / dernier snapshot, nombre de snapshots, lots couverts, `historyDays`, couverture temporelle %, incohérences (qualité).
- **Progression vers les seuils ML** (§47) : `snapshots current/500`, `historique current/180 j` — progression **en données**, **aucune ETA calendaire** inventée (§48).
- **Capture manuelle** : bouton « Capturer maintenant (NOW) » + champ lotId. Toujours NOW ; aucun horodatage passé accepté (§85/§43).

## Endpoints consommés (§41) — admin RBAC
`GET /status`, `GET /temporal-coverage`, `GET /lots/:id/history`, `GET /lots/:id/as-of`, `GET /backfill-audit`, `POST /capture` (NOW), `POST /lots/:id/outcome`, `POST /readiness/recompute`. **Aucun** endpoint d'activation ML/production.

## Playwright (§70/§71)
Rendu réel Chromium (logique cliente réelle, interception réseau totale) : statut COLLECTING, couverture/historique/requirements/qualité affichés, **capture manuelle NOW → nb de snapshots +1**, aucun bouton d'activation/entraînement/publication, **0 appel externe**.
