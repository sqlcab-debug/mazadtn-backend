# G2.1 — 08 · Runbook

## 1. État déployé

- **Backend** : `mazadtn-prod-backend:333` (image `f0-release-20260709-1359`). API Placement
  Engine `/api/growth/placements/*` + `/api/admin/growth/placements/*`. Flag
  `growth.placements.enabled` **OFF**. 5 tables `growth_placement(s)_*` créées, placements seedés.
- **Admin** : `mazadtn-prod-admin:135` — page **Placement Engine** dans le Growth Control Center.
- **Public www** : **inchangé** (composants préparés mais non montés).

## 2. Comportement par défaut (OFF)

`GET /api/growth/placements/homepage` → chaque placement `disabled=true`, `items=[]` →
**aucun affichage**. Vérifiable :
```bash
curl -s https://api.mazadtn.com/api/growth/placements/homepage | head -c 200
```

## 3. Activer un placement en shadow (pré-prod d'abord)

> Prérequis : Recommendation Core + Interest Graph actifs (cf. runbooks G1.2A/B).

1. `growth.enabled = true` + `growth.placements.enabled = true`.
2. Le placement reste **disabled** tant que sa **feature** est en control (FeatureDecision).
   Pour l'activer, créer une expérience G1.4A sur le `feature_key` (ex. `homepage_recommended`)
   et la passer `running` avec un rollout (trafic %).
3. Vérifier via l'admin → **Placement Engine** → « Résoudre (anonyme) » ou
   `GET /api/admin/growth/placements/preview?key=homepage.recommended`.
4. `POST /api/admin/growth/placements/recalculate` (MFA) pour peupler l'historique/les slots.

## 4. Varier un placement (BONUS, sans toucher le frontend)

Insérer une règle dans `growth_placement_rules` :
```sql
INSERT INTO mazadtn.growth_placement_rules (placement_key, dimension, match_value, size_override, feature_key_override)
VALUES ('homepage.recommended', 'language', 'ar', 8, 'homepage_recommended_ar');
```
Le moteur applique automatiquement l'override selon le contexte du sujet.

## 5. Redéployer

- Backend : cf. runbook backend (CodeBuild `mazadtn-f0-backend-build` → deploy_td `mazadtn-prod-backend`).
- Admin : CodeBuild avec `--source-location-override admin-src.zip --buildspec-override buildspec-admin.yml`
  → deploy_td `mazadtn-prod-admin` → invalidation CF (`MSYS_NO_PATHCONV=1`).

## 6. Monter les composants sur le site public (rollout réel, futur)

Voir `06-Frontend.md` §4 : ajouter `<GrowthPlacement placementKey="…" />` dans `Home.jsx`,
puis redéployer le **www** (`buildspec-fe-src.yml` → `mazadtn-prod-frontend`). Tant que les
flags sont OFF, le composant reste invisible.
