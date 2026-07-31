# G1.0 — 06 · Rollback

> **Objet** : moyens de désactivation immédiate et de retour arrière. Le wiring est
> **additif** et **gaté OFF** — le rollback est trivial et sans perte métier.

## 1. Désactivation à chaud (aucun redéploiement)

Le wiring ne produit **aucune** écriture tant que `growth.enabled` = OFF (défaut PROD).
Trois leviers, du plus fin au plus radical :

| Levier | Effet | Où |
|--------|-------|-----|
| `growth.enabled = false` | GATE global : `onDomainEvent` sort immédiatement | `app_settings` (runtime, cache 5 s) |
| `growth.monitor_only = true` | Empêche toute capacité active | `app_settings` |
| **Kill Switch** | Force `campaigns/external_calls/tracking = false` + `monitor_only = true` + audit | `POST /api/admin/growth/governance/kill-switch` |

> En PROD, `growth.enabled` est **déjà OFF** : le déploiement G1.0 est inerte par défaut.
> L'émission métier reste présente mais **non consommée** (coût négligeable, cf. `03`).

## 2. Kill Switch (procédure)

```http
POST /api/admin/growth/governance/kill-switch
Authorization: Bearer <ADMIN/SUPER_ADMIN + MFA>
{ "reason": "incident #NNN — coupure Growth" }
```
Effet : `GrowthGovernanceService.killSwitch()` remet tous les flags de capacité à OFF,
force `monitor_only`, et journalise l'action (`growth_governance_audit`). Réversible.

## 3. Retour arrière du binaire (redéploiement image N-1)

Le déploiement swappe **uniquement l'image** du conteneur 0 (patch runtime préservé).
Pour revenir à la révision précédente :

```bash
# Revenir à l'image f0-release-20260708-1614 (rev 325 fonctionnelle)
python deploy_td.py mazadtn-prod-backend mazadtn-prod-backend f0-release-20260708-1614
aws ecs wait services-stable --cluster mazadtn-prod-cluster --services mazadtn-prod-backend --region eu-west-3
```

Ou pointer le service sur la task-def antérieure :
```bash
aws ecs update-service --cluster mazadtn-prod-cluster --service mazadtn-prod-backend \
  --task-definition mazadtn-prod-backend:325 --force-new-deployment --region eu-west-3
```

## 4. Suppression des émissions (dernier recours, code)

Le wiring est 100 % additif : retirer les blocs `// ── G1.0 …` (appels `emitGrowth`) et
les injections `@Optional() eventEmitter?` restaure l'état pré-G1.0 sans effet de bord.
Fichiers concernés :
`auth/auth.service.ts`, `bids/bids.service.ts`, `sales/sales.service.ts`,
`cron/sales.cron.ts`, `payments/payments.service.ts`, `user-alerts/user-alerts.service.ts`,
+ pont `common/growth-events.ts` et `growth-engine/wiring/growth-wiring.service.ts`.

## 5. Données

Aucune migration destructive. Les tables `growth_*` sont créées par DDL idempotent au
boot (G0.2/G0.3). Un rollback binaire n'altère aucune donnée métier. Les lignes shadow
éventuelles (si `growth.enabled` avait été activé) sont purement analytiques et
supprimables sans impact (`DELETE FROM mazadtn.growth_tracking_events WHERE shadow = true`).

## 6. Vérification post-rollback

```bash
# API métier vivantes + growth admin protégé (401 sans token)
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/lots/active         # 200
curl -s -o /dev/null -w "%{http_code}\n" https://api.mazadtn.com/api/admin/growth/wiring/stats  # 401
```
