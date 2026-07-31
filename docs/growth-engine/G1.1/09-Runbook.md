# G1.1 — 09 · Runbook opérationnel

> État par défaut : **OFF** (aucun calcul d'alerte, aucun envoi).

## 1. État nominal (PROD)

- Image backend `f0-release-20260708-1758` (task-def `mazadtn-prod-backend:327`).
- `growth.enabled = OFF`, `growth.alerts.enabled = OFF`, `growth.externalCalls = OFF`.
- 7 tables `growth_alert_*` créées (DDL idempotent au boot), **vides**.
- Le listener sort immédiatement → **zéro** calcul, **zéro** écriture.

## 2. Activation shadow progressive (pré-prod d'abord)

> On n'active **que le calcul shadow**. `externalCalls` reste OFF (aucun envoi possible).

1. Pré-prod : poser `growth.enabled = true` **et** `growth.alerts.enabled = true`.
2. Générer du trafic métier (activation de vente/lot, enchère, paiement, alerte).
3. Vérifier `GET /api/admin/growth/alerts/stats` :
   - `engine.events` / `engine.matched` augmentent ;
   - `engine.errors` reste à 0 ;
   - `overview.blockedConsent` / `blockedFrequency` cohérents.
4. Vérifier la latence API (p95) : impact attendu **nul** (listener non attendu).
5. `POST /api/admin/growth/alerts/recalculate` (MFA) pour peupler à partir des lots actifs.
6. Si OK et décision prise : répéter en PROD avec surveillance.

## 3. Commandes utiles

```bash
# Révision service
aws ecs describe-services --cluster mazadtn-prod-cluster --services mazadtn-prod-backend \
  --region eu-west-3 --query "services[0].taskDefinition"

# Logs (filtre moteur d'alertes)
aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "AlertMatch"
aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "AlertsShadow"

# Observabilité (token ADMIN/SUPER_ADMIN)
curl -s https://api.mazadtn.com/api/admin/growth/alerts/stats -H "Authorization: Bearer <token>"
```

## 4. Diagnostic

| Symptôme | Cause probable | Action |
|----------|----------------|--------|
| `engine.events` = 0 (alerts ON) | flag non propagé (cache 5 s) / trafic nul | attendre 5 s ; générer un événement |
| Beaucoup de `BLOCKED_CONSENT` | opt-in RGPD absents (attendu tant que consentements vides) | normal en shadow ; calibrer avant activation canaux |
| `BLOCKED_FREQUENCY` élevé | caps trop bas | ajuster `growth_preferences` (daily/weekly) |
| `engine.errors` > 0 | requête contexte/écriture en échec | `aws logs tail … AlertMatch` |
| Aucun match catalogue | aucune règle active / lot sans contexte | vérifier `growth_alert_rules` (is_active) |

## 5. Incident → coupure immédiate

1. `growth.alerts.enabled = false` (app_settings) → moteur inerte en ≤ 5 s, ou
2. `growth.enabled = false` (coupe tout le Growth), ou
3. Kill-switch Growth (`POST /api/admin/growth/governance/kill-switch`, MFA), ou
4. Rollback image N-1 (cf. `10-Rollback.md`).

Aucune de ces actions n'affecte le métier (Bids, Sales, Payments, Legal intacts).

## 6. Garde-fous permanents

- Le métier n'importe **rien** du module (couplage impossible).
- Listener **et** match engine **ne lèvent jamais**.
- `externalCalls` OFF = **aucun** envoi réel possible en G1.1.
