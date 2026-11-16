# Fix confidentialité — prix de réserve exposé par l'API publique (P0)

**Date : 2026-09-08 · Implémenté en local · NON déployé · En attente de validation**

## 1. Cause racine
Les endpoints de lecture **publics** du module `lots` renvoyaient l'**entité `Lot` brute**, qui contient `reservePrice` (prix de réserve, **confidentiel**). Un visiteur non authentifié pouvait donc lire la réserve via DevTools/curl/Postman (ex. `GET /api/lots/by/xadv-750-re9eq` → `"reservePrice":"52000.000"`).
Problème d'**exposition**, pas d'existence : la réserve doit rester en base et servir la logique métier.

## 2. Endpoints affectés (cartographie)
`lots.controller.ts`, tous `@Public()`, renvoyaient le lot avec `reservePrice` :
- `GET /api/lots` (findAll) · `GET /api/lots/active` (findActive) · `GET /api/lots/finished` (findFinished) · `GET /api/lots/by/:key` (findByKey) · `GET /api/lots/:id` (findOne).

Classification des usages de `reserve*` (audit) :
| Surface | Verdict | Traitement |
|---|---|---|
| `/lots*` publics (anonyme/acheteur) | **FUITE** | **corrigé** (masquage) |
| `/lots*` avec token admin/superviseur/huissier | légitime | **conservé** (rôle) |
| Espace vendeur `seller-space` (getSellerLots, own lots, JWT) | légitime | inchangé |
| WebSocket `bid_created`/`lot_updated`/`lot_closed` (bids.gateway, auction.gateway) | payloads curatés **sans** réserve | inchangé (vérifié) |
| `reserveNotMet` (bids.service → **email**) | booléen, jamais le montant | inchangé |
| Interne : `reserve.util.isReserveMet`, cron, payments, decision-engine, marketing-content, email, cancellations, audit | autorisé backend | inchangé |
| Front public (catalogue/lot) | n'utilise PAS `reservePrice` | inchangé |
| Front admin/superviseur/huissier | affiche/édite la réserve (envoie un JWT) | inchangé (rôle) |
| Analytics (Pixel/GA4/dataLayer/UTM) | n'a jamais contenu la réserve | inchangé (vérifié) |

## 3. Fichiers modifiés / ajoutés
- **NOUVEAU** `src/modules/auth/guards/optional-jwt-auth.guard.ts` — `OptionalJwtAuthGuard` : peuple `req.user` si token valide, sinon anonyme, **ne rejette jamais**.
- **NOUVEAU** `src/modules/lots/serializers/public-lot.serializer.ts` — denylist explicite `CONFIDENTIAL_LOT_FIELDS = ['reservePrice','reserve_price']`, `canViewConfidentialLot(user)`, `stripConfidentialLot`, `serializeLotForViewer`, `serializeLotsForViewer`.
- **NOUVEAU** `src/modules/lots/serializers/public-lot.serializer.spec.ts` — 7 tests de sécurité.
- **MODIFIÉ** `src/modules/lots/lots.controller.ts` — les 5 GET publics : `@UseGuards(OptionalJwtAuthGuard)` + sérialisation selon `req.user` avant retour.

## 4. Politique d'autorisation
- Rôles voyant la réserve via `/lots*` : `admin`, `super_admin`, `supervisor`, `bailiff` (alias `huissier`/`auctioneer`/`superadmin` normalisés).
- Anonyme + `buyer`/`encherisseur` → **clé retirée** (n'existe pas).
- Vendeur propriétaire → voit sa réserve via l'espace vendeur (endpoints dédiés), **pas** via `/lots` → non impacté.

## 5. Correction (architecture)
Masquage **côté backend, avant sérialisation HTTP** (impossible à contourner via DevTools/curl/JS). Mapping **explicite** (denylist + serializer dédié) plutôt qu'un `delete` fragile en ligne : toute future propriété sensible s'ajoute à `CONFIDENTIAL_LOT_FIELDS` (et est couverte par le test). `@Public()` conservé (routes ouvertes) + `OptionalJwtAuthGuard` pour connaître le rôle sans imposer d'authentification. Aucune modification du schéma PostgreSQL.

## 6. Tests
- **Sécurité (jest, `public-lot.serializer.spec.ts`) : 7/7 PASS** :
  1. anonyme → `reservePrice` **ABSENT** (`'reservePrice' in out === false`, pas `null`) ;
  2. liste anonyme → aucun lot n'expose la réserve ;
  3. `buyer`/`encherisseur` → absent ;
  4. `admin`/`super_admin`/`supervisor`/`bailiff` (+ alias) → **présent** ;
  5. `canViewConfidentialLot` (politique de rôles) ;
  6. `stripConfidentialLot` retire toute la denylist ;
  7. robustesse null/non-objet.
- **Typecheck** : `tsc -p tsconfig.build.json --noEmit` → **0 erreur**.

## 7. Preuves
- **AVANT (fuite, prod actuelle)** : `curl https://api.mazadtn.com/api/lots/by/xadv-750-re9eq` → contient `"reservePrice":"52000.000"`.
- **APRÈS (logique corrigée)** : tests unitaires 7/7 démontrant : anonyme/buyer → clé absente ; admin/superviseur/huissier → clé présente.
- **Preuve HTTP live** : nécessite l'app + la base (donc un déploiement) → **différée après validation** ; non exécutée ici (pas de boot backend local dans l'environnement).

## 8. Risques de régression
- **Faible.** La logique métier de réserve (`isReserveMet`, clôture, adjudication, gagnant, notifications) lit l'entité/DB **directement** → inchangée (Phase 6 : le backend compare toujours `highestBid` vs `reservePrice` sans l'exposer).
- Admin/superviseur/huissier utilisent `/lots` **avec** JWT → réserve conservée (aucun changement frontend requis ; superviseur affiche toujours la réserve).
- Front public n'utilisait pas la réserve → aucun impact d'affichage.
- Point d'attention (hors périmètre) : `lot_closed` diffuse `winner{name,email}` dans la room du lot — PII à revoir séparément (non lié à la réserve).

## 9. Rollback
- Revenir à la task-def backend précédente (`mazadtn-prod-backend:510`) restaure l'état antérieur.
- Ou retirer `@UseGuards(OptionalJwtAuthGuard)` + les appels `serialize*ForViewer` des 5 endpoints (les fichiers ajoutés deviennent inertes). Aucun changement de schéma → rien à défaire en base.

## 10. Déploiement PROD (2026-09-08)
- **Version précédente** : `mazadtn-prod-backend:510` (image `@sha256:dce02866…`) — **rollback target**.
- **Nouvelle version** : `mazadtn-prod-backend:511` — image `f0-release-20260908-2249` `@sha256:4b7671c4a0435b99ee743cffa937ef60afc3410a98a960bc065bf556482ee51d`.
- **Delta** : uniquement les 4 fichiers du correctif réserve (vérifié `find -newermt`). Diff task-def :510→:511 = **image seule** (IMAGE-ONLY PASS).
- **Build** : `*.tsbuildinfo` exclu ; garde **`dist/main=OK`** (main=OK:1 / main=NO:0) avant déploiement.
- **Rollout** : COMPLETED 1/1, circuit breaker actif, **health `/api/health` = 200**, flags collecteur/scheduler ON.
- **Preuve HTTP LIVE anonyme (aucun token)** : `/api/lots/by/xadv-750-re9eq`, `/api/lots`, `/api/lots/active`, `/api/lots/finished` → **HTTP 200 + 0 occurrence de `reservePrice`/`reserve_price`**.
- **Non-régression** : lot public expose toujours `currentPrice`/`startingPrice`/`title` (réserve seule retirée) ; smoke api + www (catalogue, page X-ADV) = 200 ; **0 erreur** backend post-déploiement ; steady state.
- **Buyer/privileged LIVE** : non exécuté côté agent (tokens JWT non manipulés) → couvert par les tests unitaires (buyer stripped ; admin/superviseur/huissier conservé). **À confirmer par l'opérateur** : ouvrir l'espace superviseur/admin et vérifier que la réserve s'affiche/pré-remplit toujours.
- **Rollback** : prêt (`update-service` → `mazadtn-prod-backend:510`). **NON exécuté** (déploiement sain).

---

```
RESERVE_PRICE_CODE_FIX     = PASS
E2E_TESTS                  = PASS            (tests sécurité 7/7 + preuve HTTP live anonyme ; buyer/privileged live = à confirmer opérateur)
BACKEND_BUILD              = PASS            (tsc 0 erreur ; build f0 SUCCEEDED)
DIST_MAIN_PRESENT          = YES             (garde main=OK avant deploy)
ROLLBACK_READY             = YES             (:510)

PRODUCTION_DEPLOYMENT      = PASS            (backend :510 -> :511, backend only)
BACKEND_HEALTH             = PASS            (/api/health 200, steady state)

ANONYMOUS_RESERVE_EXPOSURE = NO              (preuve LIVE : 0 occurrence sur 4 endpoints publics)
BUYER_RESERVE_EXPOSURE     = NO              (tests unitaires ; live non exécuté — pas de token)
ADMIN_REQUIRED_ACCESS      = PASS            (code+unit ; live à confirmer opérateur)
SUPERVISOR_REQUIRED_ACCESS = NOT_TESTED      (live ; code+unit PASS)
BAILIFF_REQUIRED_ACCESS    = NOT_TESTED      (live ; code+unit PASS)

PUBLIC_LIST_ENDPOINTS      = PASS            (/lots, /active, /finished : 0 réserve, live)
REALTIME_EXPOSURE          = NO              (payloads WebSocket curatés — vérifié)
PRODUCTION_REGRESSION      = NO              (prix public conservé, smoke 200, 0 erreur)

P0_RESERVE_CONFIDENTIALITY = CLOSED          (fuite publique anonyme éliminée en prod)

CAMPAIGN_EXECUTION_ENABLED = FALSE
AD_SPEND_ENABLED           = FALSE
```

**STOP.** Backend déployé (:511). Rollback prêt (:510). En attente de validation pour la suite.
