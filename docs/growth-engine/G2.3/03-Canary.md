# G2.3 — 03 · Canary Policy (Phase 3)

**Service** : `CanaryPolicyService` · **Endpoints** : `GET /api/admin/growth/readiness/policy`,
inclus dans `GET /api/admin/growth/readiness`.

---

## 1. Objet

Le moteur **sait dans quel mode il fonctionne**. La politique effective d'une feature est
**dérivée** (lecture seule) de l'état de l'expérience + de la whitelist + des flags. Le service ne
modifie rien.

## 2. Les politiques

| Politique | Signification | Public exposé ? |
|-----------|---------------|-----------------|
| `OFF` | Expérience non `running` ou plateforme OFF — aucun affichage | ❌ Non |
| `INTERNAL_ONLY` | Seuls les **testeurs internes** voient les recommandations (rollout 0 % + whitelist) | ❌ Non |
| `CANARY_1_PERCENT` | 1 % du trafic public + testeurs internes | ✅ Oui |
| `CANARY_5_PERCENT` | 5 % du trafic public | ✅ Oui |
| `CANARY_10_PERCENT` | 10 % du trafic public | ✅ Oui |
| `CANARY_CUSTOM` | Pourcentage atypique (≠ 0/1/5/10/100) | ✅ Oui |
| `GENERAL_AVAILABILITY` | 100 % — disponibilité générale | ✅ Oui |

## 3. Dérivation

```ts
policyForTraffic(traffic, hasWhitelist):
  traffic >= 100 → GENERAL_AVAILABILITY
  traffic == 10  → CANARY_10_PERCENT
  traffic == 5   → CANARY_5_PERCENT
  traffic == 1   → CANARY_1_PERCENT
  traffic == 0   → hasWhitelist ? INTERNAL_ONLY : OFF
  sinon          → CANARY_CUSTOM
```

`current(featureKey)` :
- Lit `growth.enabled`, `growth.placements.enabled`, `growth.experiments.enabled`,
  `growth.internalTesters`.
- Lit l'expérience la plus récente pour `feature_key` (status + traffic_percent).
- Si **tout ON** et expérience `running` → `policyForTraffic(...)`.
- Sinon, si **whitelist active** et expérience `running` à 0 % → `INTERNAL_ONLY`.
- Sinon → `OFF`.

## 4. Sortie

```json
{
  "featureKey": "homepage_recommended",
  "policy": "OFF",
  "experiment": { "key": "homepage_recommended", "status": "draft", "trafficPercent": 0 },
  "flags": { "growth": false, "placements": false, "experiments": false },
  "whitelist": { "active": false, "count": 0 },
  "publicExposed": false
}
```

`publicExposed = policy !== OFF && policy !== INTERNAL_ONLY`. **C'est le drapeau de sûreté** : tant
qu'il est `false`, aucun visiteur ne peut voir de recommandation.

## 5. État en production (post-G2.3)

Tous les flags OFF + `homepage_recommended` en **Draft/0 %** + whitelist vide →
**`policy = OFF`**, **`publicExposed = false`**. Conforme à la contrainte absolue du sprint.

## 6. Séquence d'activation prévue (hors périmètre G2.3)

`OFF` → (whitelist + valider en interne) → `INTERNAL_ONLY` → (flags ON + expérience running 1 %)
→ `CANARY_1_PERCENT` → `5 %` → `10 %` → `GENERAL_AVAILABILITY`. Chaque palier est **réversible**
instantanément (voir `07-Rollback.md`).
