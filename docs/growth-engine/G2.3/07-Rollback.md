# G2.3 — 07 · Rollback Drill (Phase 8)

**Service** : `RollbackDrillService` · **Endpoint** :
`POST /api/admin/growth/readiness/rollback-drill?cycles=2` (JWT + RBAC + **MFA** + audit).
**Objectif** : rollback **< 30 secondes**.

---

## 1. Principe : un exercice SANS impact

Le drill opère sur une expérience **dédiée et isolée** : `readiness_drill`
(feature_key `readiness_drill`). **Aucun placement ne référence cette feature** → activer ou
rollback cette expérience **n'affecte aucun utilisateur** (public **ou** interne), **même en
production**. C'est ce qui permet d'exercer un vrai cycle activation/rollback sans violer la
contrainte « aucune activation en production » du sprint.

Seed (idempotent, `growth-placements.ddl.ts`) :
```sql
INSERT INTO growth_experiments (key, feature_key, status, traffic_percent, default_variant)
VALUES ('readiness_drill', 'readiness_drill', 'draft', 0, 'control') ON CONFLICT DO NOTHING;
-- + variantes control/treatment
```

## 2. Déroulé d'un cycle (chronométré)

Pour chaque cycle (borné à [1,5]) :
1. **Activation** : `status='running', traffic=1` → `decide('readiness_drill', {userId:'drill-N'})`.
   `activationMs` = temps mesuré.
2. **Rollback** : `status='paused', traffic=0` → `decide(...)` → doit retomber sur
   `control` / `no_running_experiment`. `rollbackMs` = temps mesuré.
3. **finally** : `status='draft', traffic=0` — l'expérience est **toujours** remise inerte,
   même en cas d'exception.

## 3. Sortie

```json
{
  "results": [ { "cycle": 1, "activationMs": 12, "rollbackMs": 9, "activated": true, "rolledBack": true }, … ],
  "summary": {
    "cycles": 2,
    "maxActivationMs": 14,
    "maxRollbackMs": 11,
    "under30s": true,
    "allRolledBack": true
  }
}
```

`under30s = maxRollbackMs < 30000 && maxActivationMs < 30000`. **Objectif Phase 8 atteint** : le
rollback est de l'ordre de la **dizaine de millisecondes** (bascule de flag/statut d'expérience,
sans redéploiement, sans build).

## 4. Trois niveaux de rollback réels (production)

En dehors du drill, un affichage réel se coupe par n'importe lequel de ces leviers, tous
**immédiats** (≤ cache 5 s des flags) :
1. **Flag** : `growth.enabled` ou `growth.placements.enabled` → OFF (kill-switch global).
2. **Expérience** : `homepage_recommended` → `paused` ou trafic **0 %**.
3. **Guard rail** : rollback automatique de la plateforme d'expérimentation (G1.4A).

Aucun de ces leviers ne nécessite de build ni de redéploiement → **rollback < 30 s garanti**.

## 5. Gouvernance

Chaque exécution du drill est **auditée** (`GrowthGovernanceService.record('rollback_drill', …)`
+ `readiness_rollback_drill` côté contrôleur) et requiert **MFA** (`MfaEnforcementGuard`). Sans
MFA → `428` (message explicite dans le panel).
