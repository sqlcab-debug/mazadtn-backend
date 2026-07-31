# G3.0 — 06 · Runbook (opérations & rollback)

---

## 1. Ajouter un testeur interne (sans changer son rôle)

Renseigner `growth.internalTesters` (CSV d'emails/userIds) via *Growth → Settings* ou
`POST /api/admin/growth/flags`… non — c'est un **réglage**, pas un flag booléen. Utiliser le
même mécanisme que l'activation (une ligne `app_settings`) :

```sql
INSERT INTO mazadtn.app_settings (key, value, updated_at)
VALUES ('growth.internalTesters', 'tester1@mazadtn.com,tester2@mazadtn.com', NOW())
ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW();
```

Effet en ≤ 5 s (cache). Les rôles `admin`/`super_admin`/`internal_tester` sont **toujours**
internes, sans figurer dans la liste.

## 2. Basculer un flag (officiel, via l'UI admin)

`POST /api/admin/growth/flags` `{ "key": "growth.enabled", "value": true|false }`
(JWT + RBAC ADMIN/SUPER_ADMIN + **MFA** + audit). C'est le chemin recommandé pour un admin
humain. Le cache est invalidé immédiatement (`config.invalidate()`).

## 3. Rollback (INSTANTANÉ, ≤ 5 s)

N'importe lequel, du plus fort au plus ciblé :

| Levier | Action | Effet |
|--------|--------|-------|
| **Kill-switch global** | `growth.enabled` → false | Tout le moteur inerte |
| **Placements** | `growth.placements.enabled` → false | Tous les placements `disabled` |
| **Expérience** | `homepage_recommended` → `paused` (ou trafic 0 %, déjà le cas) | FeatureDecision → control |
| **Guard rail** | rollback auto de la plateforme d'expérimentation (G1.4A) | Idem |

Aucun redéploiement, aucun build. Le cache flag (5 s) garantit l'application quasi immédiate.
La mécanique a été **chronométrée < 30 s** par le rollback drill G2.3 (expérience isolée).

Exemple de rollback complet (tâche one-shot ou UI) :
```sql
UPDATE mazadtn.app_settings SET value='false', updated_at=NOW() WHERE key='growth.enabled';
```

## 4. Passer à CANARY_1_PERCENT (décision métier, aucun dev)

1. Vérifier *Growth → Canary Readiness* = GO / GO AVEC RÉSERVES.
2. `homepage_recommended` → trafic **1 %** (via la plateforme d'expérimentation, MFA).
3. Observer *Growth → Operations* (CTR/latence/fallback) + guard rails.

## 5. Vérifications de sûreté (à tout moment)

```bash
# Public/anonyme DOIT être disabled/items:[]
curl -s https://api.mazadtn.com/api/growth/placements/homepage | jq '.placements["homepage.recommended"] | {disabled,reason,items:(.items|length)}'
# Attendu en INTERNAL_ONLY : { "disabled": true, "reason": "feature_out_of_traffic", "items": 0 }
```

## 6. Réserve infra (rappel)

**Redis / BullMQ non provisionnés** → traitements asynchrones inertes. Sans impact sur la
décision de feature, le rendu ou la télémétrie synchrone, mais **à lever avant une montée en
charge** (canary 5–10 %+). Cf. [[platform-capacity]].
