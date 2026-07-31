# G1.1 — 02 · Alert Rules (moteur de règles)

## 1. Types de règles (configurables)

| Type (`rule_type`) | `config` | Évalué contre |
|--------------------|----------|---------------|
| `category` | `{ categoryId }` ou `{ categoryIds: [] }` | attribut lot |
| `brand` | `{ brand }` | attribut lot (enrichissement futur) |
| `model` | `{ model }` | attribut lot (enrichissement futur) |
| `city` | `{ city }` | gouvernorat / ville du lot |
| `price_min` | `{ value }` | prix ≥ value |
| `price_max` | `{ value }` | prix ≤ value |
| `seller` | `{ sellerId }` | attribut lot |
| `bailiff` | `{ bailiffId }` | relation huissier (enrichissement futur) |
| `sale_type` | `{ saleType }` | type de vente |
| `date` | `{ from, to }` | fenêtre `startsAt` |
| `keyword` | `{ keyword }` | ILIKE titre/description |
| `lot_state` | `{ state }` | statut du lot |
| `outbid` | `{}` | routage événement `bid.outbid` |
| `favorites` | `{}` | lots en favori (best-effort) |
| `user_history` | `{}` | activité passée (relationnel) |
| `segment` | `{ segmentId }` | appartenance segment (relationnel) |

## 2. Deux familles d'évaluation

- **Attributs de lot** (`AlertRuleEngineService.LOT_ATTRIBUTE_TYPES`) : évaluées par un
  **évaluateur PUR** (`evaluate(rule, lotContext)`), sans I/O, retournant `{ matched, reasons }`.
- **Relationnelles** (`outbid`, `favorites`, `user_history`, `segment`) : résolues en amont
  par le `MatchService` via la sélection des candidats (routage d'événement / jointures).

## 3. Contexte de lot (`LotContext`)

Dérivé en lecture seule de `mazadtn.lots` (+ `sales.sale_type`) :
`categoryId, city (=gouvernorat||ville), price (=current||starting), sellerId, saleType,
status, title, description, startsAt, endsAt`. `brand`/`model`/`bailiffId` sont réservés à
un enrichissement catalogue ultérieur (pas de colonne dédiée aujourd'hui).

## 4. Règle = préférence (aucun envoi)

Une règle est une **préférence** stockée dans `growth_alert_rules`. Sa satisfaction produit
un **match shadow**, jamais une notification. Champs : `channel` (email/sms/whatsapp/push,
recommandation), `priority` (P0–P3), `is_active`.

## 5. Modèle de données (7 tables `growth_alert_*`)

| Table | Rôle |
|-------|------|
| `growth_alert_rules` | règles/préférences utilisateur |
| `growth_alert_matches` | matches calculés (SHADOW), `status`, `scheduled_at` |
| `growth_alert_history` | historique des alertes calculées |
| `growth_alert_channels` | préférences de canal par utilisateur |
| `growth_alert_frequency` | compteurs de fréquence par fenêtre |
| `growth_alert_templates` | templates (shadow, jamais rendus/envoyés) |
| `growth_alert_audit` | audit append-only |

Toutes additives, `CREATE TABLE IF NOT EXISTS`, aucune FK dure, vides tant que OFF.

## 6. Validation

- `rule_type` ∈ liste blanche (`ALL_RULE_TYPES`) — sinon 400.
- `channel` / `priority` bornés (défaut `email` / `P2`).
- Toute mutation auditée (`alert_rule_create|update|delete`).
