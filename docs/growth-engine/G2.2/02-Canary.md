# G2.2 — 02 · Canary (Feature Management)

> **Objet** : expérience `homepage_recommended` en **Draft / 0 %**. Aucune activation réelle.

## 1. Expérience seedée (idempotent, migration)

- `growth_experiments` : `key='homepage_recommended'`, `feature_key='homepage_recommended'`,
  `status='draft'`, `traffic_percent=0`, `default_variant='control'`.
- `growth_experiment_variants` : `control` (poids 50, is_control) + `treatment`
  (« Recommandations », poids 50).
- `growth_experiment_audiences` : `all`.

Seedée via DDL `INSERT … ON CONFLICT DO NOTHING` → présente dans la Feature Management, prête.

## 2. Inerte par conception

FeatureDecision ne considère que les expériences **`running`**. Une expérience **Draft** →
`decide('homepage_recommended', ctx)` renvoie `enabled:false, variant:'control',
reason:'no_running_experiment'` → placement `disabled`.

Même passée en `running` avec trafic **0 %**, `inTraffic=false` → `control`.

## 3. Passage 0 % → 1 % (canary)

Depuis l'admin (RBAC + MFA), sans aucun redéploiement :
1. `POST /api/admin/growth/experiments/:id/start-shadow` → `running`.
2. `PATCH /api/admin/growth/experiments/:id { trafficPercent: 1 }`.
3. (Prérequis) `growth.enabled` + `growth.placements.enabled` = ON.

Résultat : ~1 % des visiteurs (bucket déterministe stable) reçoivent la variante `treatment`
→ recommandations affichées ; les autres → `control` → rien.

## 4. Affectation stable

Le split est **déterministe** (`sha1(exp|subject)` — cf. G1.4A) : un visiteur garde toujours
la même variante. Montée progressive 1 → 5 → 10 %… sous guard rails.

## 5. Rollback immédiat

- Trafic 0 % / statut `paused` / `rollback` (admin), ou
- `growth.placements.enabled = false`, ou
- guard rail automatique (erreur/latence/CTR) → rollback auto.

Le composant redevient `null` en ≤ 5 s (cache flags) → Homepage identique.
