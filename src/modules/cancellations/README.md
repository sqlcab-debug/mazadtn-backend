# Module Cancellations — MazadTN

**Workflow d'annulation contrôlée pour ventes et lots — ISO 27001 compliant**

---

## 1. Vue d'ensemble

Ce module implémente le workflow complet d'annulation des ventes/lots demandé
par la mission. **Aucune donnée n'est jamais supprimée physiquement.**

### Workflow général

```
ACTIVE/PUBLISHED → request-cancellation → FROZEN
                                              ↓
                                       CANCELLATION_PENDING
                                              ↓
                                         CANCELLED (ou rejected → restore)
```

Si paiement/livraison/adjudication détectés → **LEGAL_DISPUTE_REQUIRED**
(blocage juridique, intervention manuelle).

---

## 2. Fichiers du module

```
src/modules/cancellations/
├── README.md (ce fichier)
├── cancellations.module.ts            ← module NestJS
├── cancellations.service.ts           ← service principal (workflow + transactions + locks)
├── entities/
│   ├── cancellation-request.entity.ts ← table cancellation_requests
│   └── bailiff-office.entity.ts       ← table bailiff_offices
├── dto/
│   ├── request-cancellation.dto.ts    ← reason + category
│   ├── reject-cancellation.dto.ts     ← reject + bailiff approve
│   └── force-cancel.dto.ts            ← FORCE_CANCEL (super_admin)
├── enums/
│   └── cancellation.enums.ts          ← tous les enums et constantes
├── helpers/
│   └── audit-snapshot.helper.ts       ← SHA-256 + snapshots + IP/UA
├── guards/
│   └── bailiff.guard.ts               ← contrôle rôle + assignment huissier
└── controllers/
    ├── admin-cancellations.controller.ts    ← endpoints admin/superviseur
    └── bailiff-cancellations.controller.ts  ← endpoints huissier
```

Total : **12 fichiers** créés.

---

## 3. Endpoints exposés

### Admin / Superviseur

| Méthode | Route | Description |
|---------|-------|-------------|
| POST | `/admin/sales/:id/request-cancellation` | Crée demande, gèle vente |
| POST | `/admin/sales/cancellation-requests/:requestId/approve` | Approuve la demande |
| POST | `/admin/sales/cancellation-requests/:requestId/reject` | Rejette, restaure si possible |
| POST | `/admin/sales/:id/force-cancel` | **SUPER_ADMIN** — bypass |
| POST | `/admin/lots/:id/request-cancellation` | idem pour lot |
| POST | `/admin/lots/cancellation-requests/:requestId/approve` | idem |
| POST | `/admin/lots/cancellation-requests/:requestId/reject` | idem |
| POST | `/admin/lots/:id/force-cancel` | **SUPER_ADMIN** |
| GET  | `/admin/cancellation-requests` | Liste les demandes actives |
| GET  | `/admin/cancellation-requests/:id` | Détail d'une demande |

### Huissier (BAILIFF)

| Méthode | Route | Description |
|---------|-------|-------------|
| POST | `/bailiff/sales/:id/request-cancellation` | Demande d'annulation (huissier propriétaire) |
| POST | `/bailiff/lots/:lotId/request-cancellation` | idem lot |
| POST | `/bailiff/cancellation-requests/:requestId/approve` | Approbation huissier |
| POST | `/bailiff/cancellation-requests/:requestId/reject` | Rejet huissier |
| GET  | `/bailiff/cancellation-requests` | Liste BAILIFF_PENDING |
| GET  | `/bailiff/cancellation-requests/:id` | Détail |

---

## 4. Règles métier appliquées (résumé)

✅ Aucune suppression physique (DELETE) sur sales, lots, bids, payments, etc.
✅ Transition contrôlée : ACTIVE → FROZEN → CANCELLATION_PENDING → CANCELLED
✅ Index unique partiel : une seule demande active par entité
✅ Validation huissier obligatoire si enchères présentes
✅ LEGAL_DISPUTE_REQUIRED si paiement/livraison/adjudication
✅ Cascade annulation vente → lots non vendus (lots vendus → LEGAL_DISPUTE)
✅ Restauration du statut précédent en cas de rejet (sauf LEGAL_DISPUTE)
✅ Refunds : refund_status passe en REVIEW_REQUIRED, jamais auto-refund
✅ FORCE_CANCEL réservé SUPER_ADMIN avec double-confirmation

---

## 5. Sécurité appliquée

✅ JWT obligatoire (JwtAuthGuard) sur tous les endpoints
✅ Roles strictes (admin, supervisor, super_admin, bailiff)
✅ BailiffGuard : vérifie assignation + bureau propriétaire
✅ Rate limiting (Throttle) : 20 req/min normal, 3 req/5min FORCE_CANCEL
✅ Validation DTO stricte (class-validator) : motif min 20 chars (50 pour FORCE)
✅ Transaction PostgreSQL + advisory lock (pg_advisory_xact_lock)
✅ Protection contre concurrence : check unicité + lock
✅ Pas de DELETE physique nulle part dans le service
✅ Protection IDOR : ParseUUIDPipe + ownership check via BailiffGuard

---

## 6. ISO 27001 — Couverture

✅ Logging exhaustif (activity_logs étendue avec snapshot/hash)
✅ Snapshot_before + snapshot_after JSON sur chaque action
✅ Integrity hash SHA-256 sur chaque cancellation_request et activity_log
✅ IP address + User-Agent + Request-ID capturés
✅ Actor_role + actor_id traçables
✅ Timestamps UTC (TIMESTAMPTZ Postgres)
✅ Catégorisation (LEGAL/ERROR/FRAUD/...) + sévérité (INFO/WARNING/CRITICAL)
✅ Non-répudiation via hash + insertion immuable
✅ Audit exportable via SQL standard
```

A.5.30 / A.8.13 / A.8.14 / A.8.15 / A.8.16 / A.8.32 / A.18.1.3

---

## 7. Base de données

### Nouvelles tables

#### `mazadtn.cancellation_requests` (création complète, 31 colonnes)
Champs clés : `entity_type`, `entity_id`, `status`, `requires_bailiff_approval`,
`bailiff_decision`, `previous_status`, `new_status`, `refund_required`,
`refund_status`, `is_force_cancel`, `snapshot_before`, `snapshot_after`,
`integrity_hash`.

Index :
- `idx_cancellation_requests_status`
- `idx_cancellation_requests_entity`
- `idx_cancellation_requests_sale` (partial)
- `idx_cancellation_requests_lot` (partial)
- `uniq_active_cancellation_per_entity` (**UNIQUE partial** sur status IN actifs)

#### `mazadtn.bailiff_offices`
Registre des bureaux d'huissiers (10 colonnes).

### Tables étendues (ALTER TABLE idempotent)

- `users.bailiff_office_id UUID` + `idx_users_bailiff_office`
- `sales.created_by_role VARCHAR(30)`
- `sales.bailiff_office_id UUID`
- `sales.assigned_bailiff_id UUID`
- `idx_sales_status`, `idx_sales_bailiff_office`, `idx_lots_status`
- `payments.refund_required BOOLEAN`
- `payments.refund_status VARCHAR(30)`
- `payments.refund_reason TEXT`
- `payments.refund_reviewed_by UUID`
- `payments.refund_reviewed_at TIMESTAMPTZ`
- `activity_logs.actor_role`, `snapshot_before`, `snapshot_after`, `integrity_hash`,
  `ip_address`, `user_agent`, `request_id`, `previous_status`, `new_status`,
  `category`, `severity` (11 nouvelles colonnes)

Tout est dans `src/database/migrations.service.ts` (idempotent, ne casse rien à
chaque restart).

---

## 8. Intégration BidsService

Le service de bids refuse maintenant toute enchère si :
- `lot.status` ∈ {`frozen`, `cancellation_pending`, `cancelled`, `legal_dispute_required`}
- OU `sale.status` (parent) ∈ idem

Message d'erreur clair pour l'utilisateur :
> *"Cette vente ou ce lot est en cours d'annulation. Les enchères sont suspendues."*

---

## 9. Non implémenté en Phase 1 (à faire en Phase 2)

- ❌ **Frontend admin** (modal demande + table "Annulations en attente")
- ❌ **Frontend huissier** (espace dédié)
- ❌ **Tests unitaires + e2e** (squelettes seulement, à compléter)
- ❌ **Notifications WebSocket** (events `sale.frozen`, `sale.cancelled`, etc.)
- ❌ **Notifications email** (à brancher sur EmailService existant)
- ❌ **CRUD bailiff_offices** (création huissiers + assignation à des bureaux)
- ❌ **Endpoint FORCE_UPDATE_CANCELLED_ENTITY** (autoriser modif après cancellation pour super_admin)

Ces items sont des évolutions importantes mais Phase 1 délivre déjà le cœur
fonctionnel et juridiquement défendable du workflow.

---

## 10. Risques résiduels

- ⚠️ **Pas de tests automatisés** — toute la couverture est manuelle pour Phase 1
- ⚠️ **Notifications absentes** — les enchérisseurs ne sont pas notifiés du gel
  (à brancher EmailService + BidsGateway)
- ⚠️ **Pas de "preview cascade impact"** — l'admin ne voit pas en avance combien
  de lots seront affectés. À ajouter via endpoint GET preview.
- ⚠️ **Validation huissier-office** dépend du remplissage manuel de
  `users.bailiff_office_id` et `sales.bailiff_office_id` (pas d'UI pour ça encore)
- ⚠️ **Pas de webhook payment** — REFUND_PENDING reste dans `cancellation_requests`
  et `payments` mais aucun process automatique ne déclenche le refund Stripe

---

## 11. Test manuel rapide

Au démarrage de l'app, la `MigrationsService` exécute les migrations. Vérifier
dans les logs NestJS :

```
✓ bailiff_offices table
✓ users.bailiff_office_id
✓ cancellation_requests table
✓ uniq_active_cancellation_per_entity
✓ payments.refund_required
... (11 entrées pour activity_logs)
```

Puis test workflow basique :

```bash
# 1. Demande annulation (en tant qu'admin)
curl -X POST https://api.mazadtn.com/api/admin/sales/SALE_UUID/request-cancellation \
  -H "Authorization: Bearer $JWT_ADMIN" \
  -H "Content-Type: application/json" \
  -d '{"reason":"Test annulation — vente erronée","category":"ERROR"}'

# Retourne la cancellation_request créée, vente en status='frozen'

# 2. Vérifier que les enchères sont bloquées
curl -X POST https://api.mazadtn.com/api/bids \
  -H "Authorization: Bearer $JWT_BUYER" \
  -d '{"lotId":"LOT_UUID","amount":100}'
# → 400 "Cette vente ou ce lot est en cours d'annulation"

# 3. Approuver (si pas d'enchères)
curl -X POST https://api.mazadtn.com/api/admin/sales/cancellation-requests/REQ_UUID/approve \
  -H "Authorization: Bearer $JWT_ADMIN"
# → vente passe en status='cancelled', request.status='APPROVED'

# 4. Lister demandes en cours
curl https://api.mazadtn.com/api/admin/cancellation-requests \
  -H "Authorization: Bearer $JWT_ADMIN"
```

---

## 12. Recommandations Sprint suivant

1. **Frontend admin + huissier** (Phase 2) — modal + écran "Annulations en attente"
2. **Tests** (unit + e2e) — couverture des scénarios listés section 20 de la spec
3. **Notifications** — brancher EmailService + WebSocket gateway
4. **Bailiff offices CRUD** — UI super_admin pour créer offices + assigner users
5. **Webhook Stripe refund** — automatiser le passage REFUND_PENDING → REFUNDED
   après confirmation Stripe
6. **Endpoint preview** — `GET /admin/sales/:id/cancellation-preview` qui
   retourne le nombre de lots/bids/payments affectés AVANT la demande
7. **Dashboard ISO 27001** — vue agrégée sur les hash, intégrité, exports CSV
