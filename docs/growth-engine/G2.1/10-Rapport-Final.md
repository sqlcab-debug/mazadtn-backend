# G2.1 — 10 · Rapport Final & Verdict

**Sprint** : G2.1 — Placement Engine + Homepage Personalization
**Date** : 2026-07-09
**Périmètre** : moteur qui décide OÙ/QUOI/COMBIEN afficher (via FeatureDecision +
Recommendation Core + fallback), API shadow, page admin, composants React préparés. **Aucun
changement visible en production tant que les flags sont OFF.**

---

## 1. Résultat en une ligne

**Placement Engine complet, déployé** — backend `mazadtn-prod-backend:333` (API shadow,
gated OFF) + page **Placement Engine** dans le Growth Control Center (admin `:135`) +
composants publics **préparés mais non montés**. Preuve live : `/growth/placements/homepage`
→ tous les placements `disabled:true, items:[]`. **Zéro régression** (www intact).

## 2. Livrables par phase

| Phase | Livrable | Statut |
|-------|----------|--------|
| 1 | Audit (`00-Audit.md`) | ✅ |
| 2 | 5 tables `growth_placement(s)_*` + seed | ✅ |
| 3 | Placement Engine (10 placements, résolution) | ✅ |
| 4 | Fallback (reco anonyme / populaire / récent / fin proche / catalogue) | ✅ |
| 5 | API (public shadow + admin) | ✅ |
| 6 | Homepage Shadow (`/growth/placements/homepage`) | ✅ |
| 7 | Dashboard (page Placement Engine dans le Control Center) | ✅ |
| 8 | Frontend (composants préparés, non montés) | ✅ |
| 9 | Tests (12 backend + smoke + lint/build) | ✅ |
| 10 | Documentation (00→10) | ✅ |
| Bonus | Variation par dimension (`growth_placement_rules`) | ✅ |

## 3. Conformité aux contraintes

| Contrainte | Respect | Preuve |
|------------|---------|--------|
| Shadow par défaut | ✅ | `disabled=true`, `items=[]` (flags OFF) |
| Aucun changement visible tant que OFF | ✅ | Placements disabled ; composants non montés ; www non redéployé |
| Aucun appel externe | ✅ | Aucune sortie réseau |
| Aucune modification métier | ✅ | Lecture seule du catalogue ; site public intact |
| Compatible FeatureDecision | ✅ | Chaque placement gaté par `feature_key` via FeatureDecision |
| Compatible Recommendation Core | ✅ | Contenu via `recommend`/`recommendAnonymous` |
| Compatible Interest Graph | ✅ | Segments + reco |

## 4. Objectif stratégique

`PlacementService` est **exporté** — **seule couche autorisée** à décider de l'affichage.
Aucun écran React n'appelle le Recommendation Core directement : `<GrowthPlacement>` /
`usePlacement` passent par le Placement Engine. Tous les futurs affichages passeront par ce
moteur.

## 5. Bonus Enterprise

Variation d'un placement par **segment / langue / appareil / campagne / expérience / saison**
via `growth_placement_rules` (override de size/content/feature/fallback) — **sans modifier le
code frontend**. Le frontend appelle toujours le même placement ; le moteur adapte.

## 6. Preuves de déploiement & non-régression

- **Backend** : build `f0-release-20260709-1359` → `mazadtn-prod-backend:333`, stable ;
  `/growth/placements/homepage` → **200** `{disabled:true,items:[],reason:platform_off}` ;
  `/admin/growth/placements` → **401** ; `/growth/feature/homepage_reco` → **200** ;
  `/lots/active` → **200**.
- **Admin** : build `exploitation-f12c-20260709-1404` → `mazadtn-prod-admin:135`, stable ;
  bundle live `/assets/index-JdVEMeIG.js` **contient** « Placement Engine » / « growth-placements ».
- **www public** : titre inchangé (« MazadTN — Enchères publiques ») → **intact**.
- **Tests** : backend 12/12 ; Growth complet **170** (34 suites `--runInBand`) ; typecheck 0
  erreur ; front lint 0 erreur, `vite build` OK.

## 7. Réserves

1. **Composants publics non montés** (par conception) : présents et prêts ; le montage dans
   `Home.jsx` + redéploiement www = étape de rollout future (une ligne, documentée). Choix
   prudent pour garantir zéro risque sur le site public.
2. **Métriques temps réel / A-B live** : nécessitent l'activation des flags + expériences
   G1.4A ; l'ossature est prête.
3. **Tests composants frontend** : repo sans test-runner (cf. G2.0) — vérif = lint/build/live.

## 8. Verdict

# ✅ GO

Le Placement Engine est **livré et déployé** : il décide où/quoi/combien afficher via
FeatureDecision + Recommendation Core + fallback, expose une API shadow, une page admin et
des composants React prêts. **Aucun changement visible** (flags OFF, `disabled`, composants
non montés, www intact), **aucune modif métier**, **zéro régression**. Il devient la **seule
couche autorisée** à décider de l'affichage des recommandations, activable progressivement
par feature flag.

**Prochaine étape (rollout) :** créer une expérience G1.4A sur un `feature_key`, activer en
canary, monter `<GrowthPlacement>` dans `Home.jsx`, redéployer le www — le tout réversible
par flag.
