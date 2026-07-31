# G2.3 — 06 · Go/No-Go Checklist (Phase 7)

**Service** : `ReadinessService.checklist()` · **Endpoint** :
`GET /api/admin/growth/readiness/checklist`.

---

## 1. Objet

Une checklist **officielle** dérivée de la matrice de readiness. Une case est **cochée** si
l'élément n'est **pas** `BLOCKED` (un `WARNING` reste cochable — réserve connue, non bloquante).
`canProceedToCanary = allChecked` : **toutes** les cases doivent être cochées avant 1 %.

## 2. Éléments (12)

| # | Élément | Contrôle | Statut live |
|---|---------|----------|-------------|
| 1 | APIs Growth | Endpoints `/admin/growth/*` + `/growth/*` opérationnels | READY |
| 2 | Homepage | `<GrowthPlacement>` monté (G2.2), invisible à 0 % | READY |
| 3 | Placement Engine | ≥ 1 placement défini (`growth_placements`) | READY |
| 4 | Recommendation Core | Table de poids présente | READY |
| 5 | Interest Graph | Table de poids présente | READY |
| 6 | SEO Engine | Table de poids présente | READY |
| 7 | Feature Flags | `GrowthConfigService` opérationnel (tout OFF) | READY |
| 8 | Experiments | Expérience canary `homepage_recommended` présente | READY |
| 9 | Cache recommandations | Table de cache présente | READY |
| 10 | Redis | Provisionné ? | **WARNING** (non provisionné) |
| 11 | BullMQ / Workers | Actifs ? | **WARNING** (Redis requis) |
| 12 | Télémétrie | Table `growth_placement_telemetry` présente | READY |

## 3. Résultat

- `blocked = 0` → **aucune case décochée** → `allChecked = true` → `canProceedToCanary = true`.
- `warning = 2` (Redis, BullMQ) → réserves d'**infrastructure** documentées, **non bloquantes**
  pour un canary shadow/1 % (le bus BullMQ est inerte tant que Redis n'est pas branché, ce qui
  n'empêche ni la décision de feature, ni le rendu, ni la télémétrie synchrone).

## 4. Sortie

```json
{
  "checklist": [ { "item": "Redis", "checked": true, "status": "WARNING", "note": "…" }, … ],
  "allChecked": true,
  "canProceedToCanary": true
}
```

## 5. Décision

**Techniquement GO** pour un canary contrôlé. Les deux WARNING (Redis/BullMQ) sont à **lever
avant une montée en charge réelle** (asynchrone/queues), mais **n'empêchent pas** un
`INTERNAL_ONLY` puis `CANARY_1_PERCENT`. → Verdict global : **GO AVEC RÉSERVES** (`09-Go-NoGo.md`).
