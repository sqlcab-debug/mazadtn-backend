# G1.3 — 03 · Homepage Shadow

> **Objet** : exposer une **API shadow** de recommandations Homepage — **sans** changer
> l'UI publique, **sans** imposer d'affichage.

## 1. Service

`RecommendationHomepageShadowService.forUser(userId | null, scope)` — **gate** :
`growth.enabled` + `activation.enabled` + `homepage.enabled`. OFF → `{ disabled:true }`.

| Cas | Comportement | Contexte |
|-----|--------------|----------|
| utilisateur **avec** profil d'intérêt | `reco.recommend(userId)` (personnalisé) | `homepage_user` |
| utilisateur **sans** profil | `FallbackService` (repli explicable) | `homepage_user` |
| **anonyme** (pas de JWT) | `reco.recommendAnonymous()` via fallback | `homepage_anon` |

Calcule aussi : **top lots** pertinents (items) et **top ventes** (`scope=sales` → agrégé).

## 2. Endpoints

| Méthode | Route | Accès |
|---------|-------|-------|
| GET | `/api/growth/recommendations/homepage-shadow` | **Public** ; personnalisé si JWT valide présent, sinon anonyme |
| GET | `/api/admin/growth/recommendations/homepage-shadow/stats` | ADMIN/SUPER_ADMIN |

`?scope=lots|sales`. L'endpoint public décode le bearer token en **best-effort**
(`JwtService.verify`) pour personnaliser — jamais d'`userId` accepté depuis la requête
(pas d'usurpation).

## 3. Non-imposition (G1.3)

- **Aucune modification** du frontend public.
- L'API renvoie un résultat **shadow** que le frontend **peut** consommer plus tard — rien
  n'est forcé. Tant que le flag est OFF, l'endpoint renvoie `disabled`.

## 4. Journalisation

Si `exposure.enabled` = ON, les items (top 20) sont journalisés dans
`growth_recommendation_exposures` (contexte homepage_user/anon) : « ce qui aurait été
affiché ». Sinon, aucune écriture d'exposition.

## 5. Observabilité

`getStats()` → `{ personalized, fallback, anonymous, skipped, errors }` +
`GET /api/admin/growth/recommendations/homepage-shadow/stats`.
