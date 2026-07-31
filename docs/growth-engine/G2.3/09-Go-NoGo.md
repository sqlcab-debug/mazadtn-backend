# G2.3 — 09 · Décision Go / No-Go

**Date** : 2026-07-09 · **Décideur** : Admin MazadTN · **Feature** : `homepage_recommended`.

---

## 1. Grille de décision

| Domaine | État | Verdict |
|---------|------|---------|
| APIs Growth | Opérationnelles, gardées JWT+RBAC | ✅ READY |
| Homepage (composant monté, invisible) | `disabled:true / items:[]` en prod | ✅ READY |
| Placement Engine | Placements seedés | ✅ READY |
| Recommendation Core | Cache + poids présents | ✅ READY |
| Interest Graph | Poids présents | ✅ READY |
| SEO Engine | Poids présents | ✅ READY |
| Feature Flags | Tous OFF, kill-switch OK | ✅ READY |
| Experiments (canary) | `homepage_recommended` Draft/0 % | ✅ READY |
| Cache | Présent | ✅ READY |
| Télémétrie | Table + endpoint + dashboard | ✅ READY |
| **Redis** | **Non provisionné** | ⚠️ WARNING |
| **BullMQ / Workers** | **Inertes (Redis requis)** | ⚠️ WARNING |
| Pipeline (8 étapes) | `allOk:true` | ✅ |
| Whitelist testeurs internes | Opérationnelle, inactive par défaut | ✅ |
| Rollback drill | < 30 s, isolé, audité | ✅ |
| Tests | 215 Growth + 18 G2.3 verts ; typecheck 0 | ✅ |
| Sûreté public | 0 exposition (`publicExposed:false`) | ✅ |

## 2. Bloquants

**Aucun** (`blocked = 0`). Aucun élément n'interdit un canary.

## 3. Réserves (non bloquantes)

1. **Redis non provisionné** → BullMQ inerte. Sans impact sur la décision de feature, le rendu ou
   la télémétrie synchrone, mais **requis avant montée en charge** (traitements asynchrones/queues).
2. **BullMQ / Workers inertes** — corollaire de (1).

## 4. Conditions avant `CANARY_1_PERCENT`

1. ✅ Pipeline validé, télémétrie prête, dashboard en place, rollback < 30 s.
2. ✅ Whitelist prête → valider d'abord en **`INTERNAL_ONLY`** (testeurs internes uniquement).
3. ⚠️ **Provisionner Redis** + activer les workers (lever les 2 WARNING) — recommandé avant 5-10 %.
4. Ajouter des **guard rails** à `homepage_recommended`, puis passer `running` 1 %.

## 5. Verdict

# ⚠️ GO AVEC RÉSERVES

La chaîne est **techniquement prête** pour un canary contrôlé (INTERNAL_ONLY → 1 %), avec
whitelist, pipeline validé, télémétrie, dashboard, checklist et rollback < 30 s. **Deux réserves
d'infrastructure** (Redis, BullMQ) sont à lever avant une exposition élargie. **Aucun bloquant**,
**zéro exposition publique**, **zéro régression**.
