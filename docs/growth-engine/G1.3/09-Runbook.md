# G1.3 — 09 · Runbook opérationnel

> État par défaut : **tout OFF** (aucun consommateur ne calcule, aucun affichage, aucun envoi).

## 1. État nominal (PROD)

- Image backend `f0-release-20260709-1011` (task-def `mazadtn-prod-backend:330`).
- Flags d'activation : **tous OFF** ; `shadowOnly = ON` (sécurité).
- 5 tables `growth_recommendation_*` (exposures/decisions/feedback/activation_audit/quality)
  créées au boot, vides. Consommateurs inertes → zéro impact.

## 2. Activation shadow progressive (pré-prod d'abord)

> Prérequis : `growth.enabled` + `growth.recommendations.enabled` (Core) + idéalement
> `growth.interests.enabled` (profils) doivent être ON.

1. Poser `growth.recommendations.activation.enabled = true`.
2. **Smart Alerts** : `growth.recommendations.alerts.enabled = true` → générer un match
   d'alerte → vérifier une décision dans `activation/decisions` (context smart_alert).
3. **Homepage** : `growth.recommendations.homepage.enabled = true` →
   `GET /api/growth/recommendations/homepage-shadow` (avec et sans JWT) → items + fallback.
4. **Expositions** : `growth.recommendations.exposure.enabled = true` → les items Homepage
   sont journalisés (`activation/exposures`).
5. **Qualité** : `POST /api/admin/growth/recommendations/activation/quality/recompute` (MFA)
   → métriques dans `activation/quality`.
6. Vérifier la latence métier : **aucun** impact (émission alerte fire-and-forget ;
   Homepage hors chemin métier).

> `shadowOnly` reste **ON** : même tout activé, **aucune** exposition réelle frontend.

## 3. Commandes utiles

```bash
aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "RecoAlertsShadow"
aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "RecoHomepageShadow"

curl -s https://api.mazadtn.com/api/admin/growth/recommendations/activation/overview -H "Authorization: Bearer <admin>"
curl -s "https://api.mazadtn.com/api/growth/recommendations/homepage-shadow?scope=lots"
```

## 4. Diagnostic

| Symptôme | Cause probable | Action |
|----------|----------------|--------|
| `decisions` vides (alerts ON) | Core OFF / aucune alerte / cache vide | activer le Core ; générer une alerte |
| Homepage `disabled` | un flag OFF | vérifier activation + homepage |
| Beaucoup de `alert_not_recommended` | lot alerté hors top-N reco | normal (mesure de pertinence) |
| `exposures` vides | `exposure.enabled` OFF | activer le flag d'exposition |
| `fallback_rate` élevé | peu de profils d'intérêt | attendre l'accumulation G1.2A |

## 5. Incident → coupure immédiate

1. `growth.recommendations.activation.enabled = false` → tous les consommateurs inertes (≤ 5 s), ou
2. flag ciblé (`alerts`/`homepage`/`exposure`) = false, ou
3. `growth.recommendations.enabled = false` (coupe le Core), ou
4. `growth.enabled = false` (coupe tout le Growth), ou
5. Rollback image N-1 (cf. `10-Rollback.md`).

Aucune de ces actions n'affecte le métier ni les alertes réelles.

## 6. Garde-fous permanents

- Smart Alerts **émet** un signal neutre ; **n'importe rien** de la reco.
- Tous les consommateurs **ne lèvent jamais**.
- `shadowOnly` ON = verrou : **aucune** exposition réelle possible.
- Aucun envoi, aucun appel externe, aucun affichage forcé.
