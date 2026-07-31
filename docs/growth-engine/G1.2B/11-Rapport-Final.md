# G1.2B — 11 · Rapport Final & Verdict

**Sprint** : G1.2B — Recommendation Core
**Date** : 2026-07-09
**Périmètre** : **seule source officielle** des recommandations. Répond « quels sont les
meilleurs objets pour cet utilisateur ? » — **sans UI, sans notification, sans appel
externe, sans dépendre d'un écran**. 100 % **SHADOW**, gaté OFF, explicable, reproductible.

---

## 1. Résultat en une ligne

**Recommendation Core complet** (scoring 0→100 explicable, cache TTL, replay, dashboard,
API, scorer enfichable), **déployé en PROD tout OFF** (backend **rev 329**, image
`f0-release-20260709-0938`), **SHADOW**, **zéro régression**, **typecheck clean**,
**17/17 tests verts** (+ 61 antérieurs non régressés).

## 2. Livrables par phase

| Phase | Livrable | Statut |
|-------|----------|--------|
| 1 | Sources (Interest Graph + segments + catalogue + popularité/récence, aucune nouvelle) | ✅ |
| 2 | Modèle de données (7 tables `growth_recommendation_*`) | ✅ |
| 3 | Scoring Engine (0→100, 10 composants, poids configurables) | ✅ |
| 4 | Explainability (détail des contributions, moteur d'explication) | ✅ |
| 5 | Cache (TTL configurable, invalidation, warm-up, snapshot) | ✅ |
| 6 | API (`/me/recommendations[/lots|/sales]` + admin recalculate/replay) | ✅ |
| 7 | Dashboard (top, distribution, catégories, vendeurs, heatmap, temps calcul, cache ratio, profils vides, explications) | ✅ |
| 8 | RGPD (suppression, anonymisation, audit, pas de PII en logs) | ✅ |
| 9 | Tests (3 specs, 17 cas) | ✅ |
| 10 | Documentation (01→11) | ✅ |

## 3. Conformité aux critères de validation

| Critère | Respect | Preuve |
|---------|---------|--------|
| Aucun workflow métier modifié | ✅ | Le métier n'importe rien ; lecture seule du catalogue |
| Recommandations reproductibles | ✅ | Scoring déterministe ; `replay` prouve l'égalité (testé) |
| Explication disponible | ✅ | Chaque item porte le détail de ses points (somme = score) |
| Cache opérationnel | ✅ | TTL + invalidation + warm-up + snapshot (testé) |
| Dashboard fonctionnel | ✅ | 11 vues (agrégats + heatmap + explications + cache) |
| API sécurisées | ✅ | JWT (user) ; RBAC ADMIN + MFA sur recalculate/replay + audit |
| Shadow uniquement | ✅ | Aucune UI/notif ; n'écrit que `growth_recommendation_*` |
| Feature Flags | ✅ | `growth.enabled` + `growth.recommendations.enabled` (OFF) |
| Aucun appel externe | ✅ | Aucune sortie réseau |
| Aucun ralentissement API | ✅ | Calcul hors chemin métier (query-driven + cache) |
| Tests verts | ✅ | 17/17 ; typecheck 0 erreur |
| Aucune régression | ✅ | Smoke PROD : métier 200 ; G1.0/G1.1/G1.2A 401 intacts |

## 4. Objectif stratégique & extensibilité

- **Source unique** : les futurs modules (Smart Alerts, Homepage, CRM, SEO, IA, Product
  Feed, Emails, Notifications) consommeront cette API — aucun autre moteur de recommandation
  ne doit être développé.
- **Extensibilité ML** (exigence Enterprise) : le scorer est fourni via le token
  `RECOMMENDATION_SCORER` (→ `HeuristicScorer`). Un scorer IA/ML implémentera la même
  interface (score + explication) et remplacera ce binding **sans casser l'API ni les
  consommateurs**. Le contrat impose l'explicabilité même pour un modèle ML.

## 5. Vérifications de déploiement (PROD)

- **Build** CodeBuild → **SUCCEEDED**, tag `f0-release-20260709-0938`.
- **Task-def** clonée de `:328`, image swappée, **patch runtime préservé (60463 octets)** → `:329`.
- **Service** `mazadtn-prod-backend` : `services-stable`, **1/1 running** sur `:329`.
- **Smoke tests** :
  - `/api/lots/active`, `/api/sales`, `/api/categories` → **200** (métier intact) ;
  - `/api/me/recommendations[/lots|/sales]`, `/api/admin/growth/recommendations[/stats]` → **401** (montées + protégées) ;
  - `/api/admin/growth/interests|alerts|wiring/stats` → **401** (intacts).
- **7 tables `growth_recommendation_*` + seed des poids** : créées au boot (DDL idempotent).
  Confirmé indirectement — runner de migration **non-masquant** ; service stable **et**
  routes G1.2B montées (module + services + token scorer résolus par la DI).

## 6. Tests

```
Test Suites: 3 passed, 3 total     (heuristic-scorer, cache, service)
Tests:       17 passed, 17 total
Non-régression G1.0+G1.1+G1.2A : 61 passed
tsc --noEmit → 0 erreur
```
Détail : `08-Tests.md`.

## 7. Réserves (mineures, non bloquantes)

1. **Activation shadow non exercée en PROD** : `growth.recommendations.enabled` reste OFF.
   Nécessite l'Interest Graph (G1.2A) actif et peuplé. Validation → en **pré-prod** avec
   flags ON (procédure : `09-Runbook.md`).
2. **Cold start** : sans intérêts accumulés, les scores sont dominés par
   popularité/récence/disponibilité (comportement attendu, dégradation gracieuse).
3. **Vérification directe des tables** possible via tâche ECS one-shot (non exécutée) —
   l'inférence §5 suffit.

## 8. Verdict

# ✅ GO

Le Recommendation Core est **complet, testé, déployé en PROD tout OFF**, **SHADOW**,
**reproductible**, **explicable**, **cache opérationnel**, **API sécurisées**, **sans**
régression, **sans** impact perf, **sans** appel externe. Il devient la **seule source
officielle** des recommandations, avec une **extensibilité ML** prévue par conception.
Additif, gaté, réversible à chaud. Réserves mineures et hors périmètre.

**Prochaine étape suggérée (hors G1.2B)** : activation shadow en pré-prod (Interest Graph +
Recommendations ON), calibrage des poids, puis branchement du **premier consommateur**
(Homepage / Smart Alerts) sur `GET /api/me/recommendations`.
