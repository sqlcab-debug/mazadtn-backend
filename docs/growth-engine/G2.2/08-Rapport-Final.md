# G2.2 — 08 · Rapport Final & Verdict

**Sprint** : G2.2 — Homepage Personalization Canary
**Date** : 2026-07-09
**Périmètre** : monter `<GrowthPlacement>` sur la Homepage publique, créer l'expérience
`homepage_recommended` (Draft / 0 %), télémétrie, dashboard — **sans aucun changement visible**.

---

## 1. Résultat en une ligne

**Composant monté sur la Homepage, invisible** : le bundle www contient `<GrowthPlacementSafe
placementKey="homepage.recommended">`, mais le placement renvoie `disabled` (canary 0 %) → le
composant rend `null` → **Homepage identique**. Déployé backend `:334` + admin `:136` + **www
`:270`**. **Zéro régression.**

## 2. Livrables par phase

| Phase | Livrable | Statut |
|-------|----------|--------|
| 1 | Audit (`00-Audit.md`) | ✅ |
| 2 | Montage (`<GrowthPlacementSafe>` dans Home.jsx, error boundary) | ✅ |
| 3 | Feature Management (expérience `homepage_recommended` Draft/0 %, seedée) | ✅ |
| 4 | Fallback (rien si control — `null`) | ✅ |
| 5 | Télémétrie (impression/clic/scroll/visibilité/CTR/latence/fallback) | ✅ |
| 6 | Dashboard (page Homepage Perso) | ✅ |
| 7 | Tests (17 backend + smoke + lint/build) | ✅ |
| 8 | Déploiement (backend + admin + www, canary 0 %) | ✅ |
| 9 | Documentation (00→08) | ✅ |

## 3. Conformité aux critères

| Critère | Respect | Preuve |
|---------|---------|--------|
| Homepage identique | ✅ | Composant `null` (placement disabled) ; titre www inchangé |
| Composant monté | ✅ | Bundle www contient « homepage.recommended » |
| Hidden quand disabled | ✅ | `GrowthPlacement` rend `null` ; smoke `disabled:true` |
| Rollback immédiat | ✅ | Flag / trafic 0 % / pause / rollback / guard rail auto |
| Télémétrie disponible | ✅ | Endpoint + table + dashboard (inactive à 0 %) |
| Dashboard mis à jour | ✅ | Page « Homepage Perso » (14ᵉ page Growth) |
| Aucun impact SEO | ✅ | `null` = aucun DOM ; `<SEO>` inchangé ; fetch client-only |
| Aucun appel externe | ✅ | Endpoints internes uniquement |
| Aucun changement visible | ✅ | Composant invisible tant que canary 0 % |
| Tests verts | ✅ | 17 backend ; lint 0 ; build OK |

## 4. Le composant ne connaît NI Reco Core, NI expériences, NI flags

`GrowthPlacement` consomme **uniquement** `GET /api/growth/placements/homepage`. Toute la
décision (flag/expérience/audience/rollout/reco/fallback) est prise côté backend par le
Placement Engine + FeatureDecision. Contrat respecté.

## 5. Sûreté du site public

- **Error boundary** `GrowthPlacementSafe` : toute erreur → `null` → Homepage jamais cassée.
- **Rend `null`** quand disabled/loading/vide → aucun flash, aucun espace vide (wrapper sans
  padding vertical = 0 px).
- **Télémétrie** fire-and-forget (`sendBeacon`) → ne bloque jamais l'UI.
- **SEO** : aucun DOM ajouté ; robots (prerender) inchangés.

## 6. Preuves de déploiement & non-régression

- **Builds** : backend `f0-release-20260709-1428`, admin `exploitation-f12c-20260709-1428`,
  www `f0-release-20260709-142854` — **3 SUCCEEDED**.
- **Déploiement** : `mazadtn-prod-backend:334`, `mazadtn-prod-admin:136`,
  `mazadtn-prod-frontend:270` — **3 stables (1/1)**.
- **CloudFront** : invalidation `/index.html` + `/admin`.
- **Smoke** :
  - `/lots/active` → **200** ; `/growth/placements/homepage` → **200** `homepage.recommended
    disabled:true` ; `POST /growth/placements/telemetry` → **`{recorded:false}`** (ignoré) ;
    `/admin/growth/placements/homepage` → **401**.
  - **www** : title inchangé ; bundle `/assets/index-CdsGNssa.js` **contient**
    « homepage.recommended » (composant monté) → rendu `null` (Homepage identique).
  - **admin** : bundle contient « Homepage Personalization » / « growth-homepage ».
- **Tests** : backend G2.2 17/17 ; Growth complet vert (`--runInBand`) ; typecheck 0 erreur ;
  front lint 0, `vite build` 2660 modules.

## 7. Objectif final atteint

Le composant est **présent dans la Homepage**, **connecté au Placement Engine**, mais
**invisible** tant que l'expérience est à 0 %. **Le passage 0 % → 1 % ne nécessite plus aucun
développement** — uniquement :
1. `homepage_recommended` → `running`, trafic **1 %** (admin, MFA),
2. `growth.placements.enabled` + `growth.enabled` = ON.

## 8. Verdict

# ✅ GO

La Homepage embarque désormais le placement personnalisé, **totalement invisible** (canary
0 %), avec télémétrie, dashboard, error boundary et rollback multi-niveaux. **Homepage
identique**, **aucun impact SEO**, **aucun appel externe**, **zéro régression**. Le premier
affichage réel est à **une bascule d'expérience** de distance — progressif, mesurable et
réversible.

**Prochaine étape (rollout) :** ajouter des guard rails à `homepage_recommended`, passer en
running 1 %, observer via *Growth → Homepage Perso*, monter progressivement.
