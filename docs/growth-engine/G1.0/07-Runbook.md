# G1.0 — 07 · Runbook opérationnel

> **Objet** : exploiter, activer progressivement et diagnostiquer le wiring en PROD.
> État par défaut : **OFF** (aucune action externe, aucune écriture shadow).

## 1. État nominal (PROD, aujourd'hui)

- Image backend : `f0-release-20260708-1720` (task-def `mazadtn-prod-backend:326`).
- `growth.enabled = OFF`, `growth.monitor_only = ON`, `growth.external_calls = OFF`.
- Émissions métier actives mais **non consommées** (gate OFF) → impact nul.
- Redis **non provisionné** → BullMQ inerte ; le shadow worker inline suffit.

## 2. Activation progressive (pré-prod → PROD, quand décidé)

> Ne JAMAIS activer `external_calls` en G1.0. On ne teste que le **shadow**.

1. **Pré-prod d'abord.** Poser `growth.enabled = true` (garde `monitor_only = true`,
   `external_calls = false`).
2. Générer du trafic métier (inscription, enchère, paiement, cron).
3. Vérifier `GET /api/admin/growth/wiring/stats` :
   - `wiring.received` / `processed` augmentent ;
   - `rejected`, `invalidSchema` restent à 0 ;
   - `shadowEvents` liste les `event_type` attendus.
4. Vérifier la latence API (p95) : Δ **< 5 ms** (cf. `03-Performance.md`).
5. Si OK et décision métier prise : répéter en PROD avec surveillance rapprochée.

## 3. Commandes utiles

```bash
# Statut service + révision
aws ecs describe-services --cluster mazadtn-prod-cluster --services mazadtn-prod-backend \
  --region eu-west-3 --query "services[0].{running:runningCount,td:taskDefinition}"

# Logs applicatifs (filtre GrowthWiring)
aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "GrowthWiring"

# Observabilité wiring (nécessite un token ADMIN/SUPER_ADMIN)
curl -s https://api.mazadtn.com/api/admin/growth/wiring/stats -H "Authorization: Bearer <token>"
```

## 4. Diagnostic

| Symptôme | Cause probable | Action |
|----------|----------------|--------|
| `wiring.received` reste 0 alors que `growth.enabled=ON` | flag non propagé (cache 5 s) / trafic nul | attendre 5 s ; générer un événement |
| `wiring.invalidSchema` > 0 | `event_type` non seedé / version ≠ 1 | vérifier `growth_event_schemas` (registre G0.3) |
| `wiring.rejected` > 0 | écriture shadow en échec | `aws logs tail … GrowthWiring` → message d'erreur |
| `outbox.FAILED`/`DEAD` > 0 | relais/consommateur en défaut (si activé) | inspecter `outbox_events` ; relais gaté par ENV |
| Δ latence API > 5 ms | régression inattendue | comparer flag ON/OFF ; cf. `03` ; au besoin rollback (`06`) |

## 5. Incident → coupure immédiate

1. `POST /api/admin/growth/governance/kill-switch` (raison + MFA) — **réversible**, ou
2. `growth.enabled = false` dans `app_settings`, ou
3. rollback image N-1 (cf. `06-Rollback.md`).

Aucune de ces actions n'affecte le métier (Legal, Payments, Bids, Sales restent intacts).

## 6. Garde-fous permanents

- Le métier n'importe **rien** du module Growth (couplage impossible).
- `emitGrowth` et `onDomainEvent` **ne lèvent jamais** → aucune panne Growth ne peut
  casser une requête métier.
- `external_calls` OFF = verrou dur : **aucun** Email/SMS/Push/WhatsApp/Meta/GA4/Brevo/
  IA/SEO/Feed réel possible en G1.0.

## 7. Contacts / suites

- Sprint suivant (hors G1.0) : consommateurs réels **gatés**, tests e2e par événement,
  provisioning Redis (ECS) pour BullMQ, mesure de charge avec `growth.enabled` = ON.
