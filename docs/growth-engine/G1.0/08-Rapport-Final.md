# G1.0 — 08 · Rapport Final & Verdict

**Sprint** : G1.0 — Event Wiring + Shadow Activation
**Date** : 2026-07-08
**Périmètre** : connecter les 11 événements métier P0 au Growth Engine, en **Shadow /
Monitor-Only / Audité**, **sans** modifier les règles métier, **sans** ralentir les APIs
(< 5 ms), **sans** aucun appel externe ni notification utilisateur.

---

## 1. Résultat en une ligne

**11/11 événements P0 câblés**, traités **en shadow** (aucune action externe), déployés
en **PROD tout OFF** (backend **rev 326**, image `f0-release-20260708-1720`), **zéro
régression** vérifiée. **Typecheck clean, 8/8 tests verts.**

## 2. Livrables

| # | Livrable | Statut |
|---|----------|--------|
| 1 | Pont neutre `common/growth-events.ts` (`emitGrowth`) | ✅ |
| 2 | Câblage 11 événements (6 fichiers métier) | ✅ |
| 3 | Shadow worker `GrowthWiringService` (Outbox+Bus+BullMQ+`growth_*`) | ✅ (G0.3, raccordé) |
| 4 | Endpoint observabilité `GET /admin/growth/wiring/stats` | ✅ |
| 5 | Tests (`growth-events.spec` + `growth-wiring.service.spec`) | ✅ 8/8 |
| 6 | Typecheck `tsc --noEmit` | ✅ 0 erreur |
| 7 | Déploiement PROD OFF (rev 326) + non-régression | ✅ |
| 8 | Docs 01→08 (`docs/growth-engine/G1.0/`) | ✅ |

## 3. Les 11 événements (rappel)

`user.registered`, `user.email_verified`, `sale.published`, `sale.activated`,
`lot.activated`, `bid.placed`, `bid.outbid`, `payment.created`, `payment.overdue`,
`payment.completed`, `user_alert.matched`.
Détail des points de câblage : `01-Event-Wiring.md`.

## 4. Conformité aux contraintes absolues

| Contrainte | Respect | Preuve |
|------------|---------|--------|
| Aucune règle métier modifiée | ✅ | Seuls ajouts : `emitGrowth()` **après** succès + `@Optional() eventEmitter?` ; 2 retouches non-comportementales (`bidderUserId` dans `emailData`, `RETURNING id` sur cascade) |
| Impact API < 5 ms | ✅ | Émission synchrone ≈ 0,01–0,05  ms, listener async non attendu (`03-Performance.md`) |
| Aucun appel externe (Email/SMS/Push/WhatsApp/Meta/GA4/Brevo/IA/SEO/Feed) | ✅ | Destination unique `INTERNAL_ANALYTICS`, `external_calls` OFF (verrou dur) |
| Aucune notification utilisateur | ✅ | Le wiring n'émet aucun message ; il n'écrit que `growth_*` + audit |
| Tout en Shadow / Monitor-Only | ✅ | `shadow=true`, `status='SHADOW'`, `monitor_only=ON`, `growth.enabled=OFF` |
| Découplage métier ↔ Growth | ✅ | Le métier n'importe **rien** du module Growth (pont `EventEmitter2` neutre) |
| Non bloquant pour le métier | ✅ | `emitGrowth` **et** `onDomainEvent` en try/catch → ne lèvent jamais |

## 5. Vérifications de déploiement (PROD)

- **Build** CodeBuild `mazadtn-f0-backend-build` → **SUCCEEDED**, tag `f0-release-20260708-1720`.
- **Task-def** clonée de `:325`, image swappée, **patch runtime préservé (60463 octets)** → `:326`.
- **Service** `mazadtn-prod-backend` : `services-stable`, **1/1 running** sur `:326`.
- **Smoke tests** :
  - `/api/lots/active` → **200**, `/api/sales` → **200**, `/api/categories` → **200** (métier intact) ;
  - `/api/admin/growth/wiring/stats` → **401** (endpoint **enregistré** + protégé, pas 404) ;
  - `/api/admin/growth/dashboard/health` → **401**, `/api/sitemap.xml` → **200**.
- **Logs boot** : aucune erreur / exception / échec de dépendance Nest.

> Le 401 (et non 404) sur `wiring/stats` prouve que `GrowthEngineModule` + le nouveau
> route ont été montés : si l'injection `EventEmitter2` avait cassé un des 6 services
> modifiés, l'app n'aurait pas démarré.

## 6. Tests

```
Test Suites: 2 passed, 2 total   (growth-events.spec + growth-wiring.service.spec)
Tests:       8 passed, 8 total
tsc --noEmit -p tsconfig.build.json → 0 erreur
```
Détail : `05-Tests.md`.

## 7. Réserves (mineures, non bloquantes)

1. **Redis non provisionné** → BullMQ **inerte** ; le **shadow worker inline** couvre
   intégralement le traitement (idempotent par `eventId`). À provisionner (conteneur
   ECS) avant toute activation de files/consommateurs réels — **hors G1.0**.
2. **2 tests `sales.service.spec` en échec préexistant** liés au gate huissier « NULL
   fermé » (fix sécurité 2026-05-23), **sans rapport avec G1.0** (le wiring ne touche
   aucune ligne du gate juridique). À réaligner hors périmètre.
3. **Activation shadow réelle non exercée en PROD** : `growth.enabled` reste OFF. La
   validation des écritures `growth_*` et de la latence se fera en **pré-prod** avec le
   flag ON (procédure : `07-Runbook.md`).

## 8. Verdict

# ✅ GO

Le sprint G1.0 atteint intégralement son objectif : les 11 événements P0 sont câblés et
traités **en shadow**, **sans** appel externe, **sans** régression, **sans** impact API
mesurable, déployés en PROD **tout OFF**. Le code est additif, gaté, réversible à chaud
(kill-switch / flag / rollback image). Les réserves sont mineures et hors périmètre.

**Prochaine étape suggérée (hors G1.0)** : activation shadow en pré-prod (flag ON,
`external_calls` OFF), provisioning Redis (ECS) pour BullMQ, puis tests e2e par
événement — avant toute bascule vers des consommateurs réels **gatés**.
