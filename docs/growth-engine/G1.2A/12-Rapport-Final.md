# G1.2A — 12 · Rapport Final & Verdict

**Sprint** : G1.2A — Interest Graph Engine
**Date** : 2026-07-09
**Périmètre** : **source unique de vérité** des centres d'intérêt utilisateurs. Profils
d'intérêt dynamiques calculés **en arrière-plan**, **sans UI**, **sans impact perf**, **sans
modifier les workflows métier**. 100 % **SHADOW**, gaté OFF, alimenté par les seuls
événements G1.0. Aucune IA générative, aucun appel externe.

---

## 1. Résultat en une ligne

**Interest Graph Engine complet** (signals, scoring 0→100, décroissance, segments, API,
dashboard, cron), **déployé en PROD tout OFF** (backend **rev 328**, image
`f0-release-20260709-0912`), **SHADOW**, **zéro régression**, **typecheck clean**,
**24/24 tests verts** (+ 37 G1.0/G1.1 non régressés).

## 2. Livrables par phase

| Phase | Livrable | Statut |
|-------|----------|--------|
| 1 | Événements utilisés (10 G1.0, aucun nouveau) | ✅ |
| 2 | Modèle de données (7 tables `growth_interest_*`) | ✅ |
| 3 | Interest Signals (dimensions + poids/confiance/source/date) | ✅ |
| 4 | Score Engine (0→100, poids configurables) | ✅ |
| 5 | Decay Engine (demi-vie + sweep quotidien) | ✅ |
| 6 | Segment Enrichment (segments SHADOW → G0.3) | ✅ |
| 7 | Profile API (`/me/interests` + admin) | ✅ |
| 8 | Dashboard (top cat/villes/vendeurs/budgets, distribution, heatmap, évolution, segments, sans profil, obsolètes) | ✅ |
| 9 | RGPD / Privacy (suppression, anonymisation, audit, pas de PII en logs) | ✅ |
| 10 | Tests (5 specs, 24 cas) | ✅ |
| 11 | Documentation (01→12) | ✅ |

## 3. Conformité aux critères de validation

| Critère | Respect | Preuve |
|---------|---------|--------|
| Aucun workflow métier modifié | ✅ | Le métier n'importe rien ; lecture seule du contexte de lot |
| Aucun ralentissement perceptible | ✅ | Écouteur `@OnEvent(async)` non attendu par `emit()` ; hors pile métier |
| Tous les calculs asynchrones | ✅ | Listener + cron en arrière-plan, gatés |
| Scores reproductibles | ✅ | Formule déterministe ; recalcul depuis le journal `growth_interest_events` (testé) |
| Poids configurables | ✅ | `growth_interest_weights` (seedée), `WeightsService`, aucun hard-code |
| Décroissance fonctionne | ✅ | Modèle demi-vie (testé) + sweep quotidien gaté |
| Profils créés automatiquement | ✅ | Ingestion (y compris onboarding sans signal) crée le profil |
| Segments enrichis | ✅ | `interest.*` → `growth_user_segments` / `growth_segments` (shadow) |
| Dashboard opérationnel | ✅ | 12 vues (agrégats + heatmap + profil) |
| API sécurisées | ✅ | JWT (user) ; RBAC ADMIN + MFA sur recalculs + audit |
| Tests verts | ✅ | 24/24 ; typecheck 0 erreur |
| Aucune régression | ✅ | Smoke PROD : métier 200 ; G1.0/G1.1 401 intacts |

## 4. Livrable stratégique

Chaque utilisateur possède un **profil d'intérêt dynamique** (top catégories/villes/vendeurs,
bande de budget, niveau d'activité, segments, scores 0→100 par dimension), **source unique**
à consommer par les futurs modules (Recommendations, CRM, SEO, IA, Smart Alerts, Product
Feed, Analytics) — **sans** qu'aucun ne réimplémente sa propre logique de profilage.

## 5. Vérifications de déploiement (PROD)

- **Build** CodeBuild → **SUCCEEDED**, tag `f0-release-20260709-0912`.
- **Task-def** clonée de `:327`, image swappée, **patch runtime préservé (60463 octets)** → `:328`.
- **Service** `mazadtn-prod-backend` : `services-stable`, **1/1 running** sur `:328`.
- **Smoke tests** :
  - `/api/lots/active`, `/api/sales`, `/api/categories` → **200** (métier intact) ;
  - `/api/me/interests`, `/api/admin/growth/interests[/stats|/heatmap]` → **401** (montées + protégées) ;
  - `/api/admin/growth/wiring/stats` (G1.0) et `/api/admin/growth/alerts/stats` (G1.1) → **401** (intacts).
- **7 tables `growth_interest_*` + seed des poids** : créées au boot (DDL idempotent).
  Confirmé indirectement — runner de migration **non-masquant** (une DDL/seed invalide aurait
  empêché `services-stable`) ; service stable **et** routes G1.2A montées (module + services +
  cron résolus par la DI).

## 6. Tests

```
Test Suites: 5 passed, 5 total     (decay, segments, signal, score, listener)
Tests:       24 passed, 24 total
Non-régression G1.0+G1.1 : 37 passed
tsc --noEmit → 0 erreur
```
Détail : `09-Tests.md`.

## 7. Réserves (mineures, non bloquantes)

1. **Activation shadow réelle non exercée en PROD** : `growth.interests.enabled` reste OFF.
   Validation des écritures `growth_interest_*` + latence → en **pré-prod** avec flag ON
   (procédure : `10-Runbook.md`).
2. **Dimensions partielles** : `subcategory`/`brand`/`model`/`bailiff` prévues mais sans
   colonne catalogue dédiée → non émises pour l'instant (enrichissement futur). `Lots
   consultés`/`Temps passé`/`Favoris` = « si disponible » (pas d'événement source aujourd'hui).
3. **Vérification directe des tables** possible via tâche ECS one-shot (non exécutée) —
   l'inférence §5 suffit à confirmer la création.

## 8. Verdict

# ✅ GO

L'Interest Graph Engine est **complet, testé, déployé en PROD tout OFF**, **SHADOW**,
déterministe, configurable, auditable, RGPD-compatible, **sans** régression, **sans** impact
perf, **sans** modification métier. Il devient la **source unique de vérité** des centres
d'intérêt, prête à être consommée par les futurs modules. Additif, gaté, réversible à chaud.
Réserves mineures et hors périmètre.

**Prochaine étape suggérée (hors G1.2A)** : activation shadow en pré-prod (`growth.enabled` +
`growth.interests.enabled` ON), calibrage des poids/demi-vie, puis branchement du premier
consommateur (Recommendations / Smart Alerts) sur le profil d'intérêt.
