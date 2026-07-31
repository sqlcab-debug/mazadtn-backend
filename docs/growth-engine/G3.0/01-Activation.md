# G3.0 — 01 · Activation INTERNAL_ONLY (Phase 2)

**Date** : 2026-07-09 · **Backend** `mazadtn-prod-backend:336` · **Admin** `mazadtn-prod-admin:138`.

---

## 1. Ce qui a été activé

| Flag (`app_settings`) | Avant | Après |
|-----------------------|-------|-------|
| `growth.enabled` | false | **true** |
| `growth.placements.enabled` | false | **true** |
| `growth.recommendations.enabled` | false | **true** |
| `growth.interests.enabled` | false | **true** |
| `growth.experiments.enabled` | false | **true** |

**Expérience** `homepage_recommended` : `draft/0 %` → **`running` / `traffic_percent=0`** (INTERNAL_ONLY).

## 2. Ce qui reste OFF (sûreté)

`growth.alerts.enabled` (aucun envoi), `growth.seoEngine.enabled` (aucun impact SEO),
`growth.monitorOnly` (true par défaut, aucune action externe), `growth.externalCalls` (OFF).
Ces clés sont **absentes** d'`app_settings` → défaut code **OFF**.

## 3. Modification de code (unique)

`GrowthConfigService.isInternalTester()` étendu : renvoie `true` pour les rôles **`admin`**,
**`super_admin`**, **`internal_tester`**, ou pour un userId/email de la whitelist
`growth.internalTesters`. **Aucun autre utilisateur** (buyer/seller/anonyme) n'est concerné.

```ts
private static readonly INTERNAL_ROLES = new Set(['admin', 'super_admin', 'internal_tester']);
async isInternalTester(ctx) {
  if (INTERNAL_ROLES.has(String(ctx.role).toLowerCase())) return true;
  // …sinon whitelist par userId/email…
}
```

## 4. Mécanisme d'activation

Les flags sont des **bascules runtime** (`app_settings`, cache 5 s). L'activation a été écrite
directement en base via une **tâche ECS one-shot** (image backend, dans le VPC, `pg` + secrets DB)
— idempotente (`INSERT … ON CONFLICT DO UPDATE`) — puis **auditée** (`growth_governance_audit`,
action `g30_internal_only_activation`). Résultat de la tâche (exit 0) :

```json
{ "flagsSet": [5 × true], "experiment": { "key": "homepage_recommended", "status": "running", "traffic_percent": 0 } }
```

## 5. Preuve de sûreté (post-activation, en direct)

Requête **anonyme** `GET /api/growth/placements/homepage` :

```
homepage.recommended: disabled=true, decision=disabled, reason=feature_out_of_traffic, items=0
```

Le `reason` est passé de `platform_off` (moteur OFF) à **`feature_out_of_traffic`** (moteur ON,
mais rollout 0 %) : **le moteur tourne réellement**, ET **le public est exclu** (0 % de trafic →
control → `disabled/items:[]`). `www` `200`, `/lots/active` `200` → **site identique**.

## 6. Ce que voit un compte interne

Un ADMIN/SUPER_ADMIN/INTERNAL_TESTER **connecté sur www.mazadtn.com** envoie son JWT →
`isInternalTester` → `FeatureDecision` renvoie `treatment` (bypass whitelist) →
`PlacementService` calcule via Recommendation Core → **recommandations affichées**. Prouvé par
les tests unitaires (whitelist + rôles internes). Vérification visuelle : se connecter à
**www.mazadtn.com** avec un compte interne → bloc « Recommandé pour vous » ; en anonyme/incognito
→ rien.
