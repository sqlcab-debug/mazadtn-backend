# G2.3 — 00 · Production Readiness (Audit global)

**Sprint** : G2.3 — Canary Validation / Production Readiness
**Date** : 2026-07-09
**Nature** : sprint de **VALIDATION** — aucune nouvelle feature métier, aucune activation
publique, aucun changement visible pour les visiteurs.

---

## 1. Objet

Certifier que la chaîne Growth (G0.2 → G2.2) est **prête pour un canary 1 %** *sans jamais
exposer un utilisateur public*. Toutes les validations se font :
- en **shadow** (flags OFF, comportement de production réel mais inerte), et
- via des **comptes internes explicitement autorisés** (whitelist) qui peuvent voir les
  recommandations même à 0 % de rollout — **aucun autre utilisateur**.

## 2. Contraintes absolues respectées

| Contrainte | Respect |
|-----------|---------|
| Aucun utilisateur public ne voit les recommandations | ✅ `homepage.recommended` → `disabled:true / items:[]` (smoke prod) |
| Validations en préprod / comptes internes uniquement | ✅ Whitelist `growth.internalTesters` + rôle `internal_tester` |
| Aucun changement visible pour les visiteurs | ✅ www inchangé (title + bundle identiques) |
| Aucune nouvelle feature métier | ✅ Uniquement lecture/validation + drill isolé |
| Aucune activation en production | ✅ Tous les flags OFF ; expériences Draft/0 % |
| Zéro régression | ✅ Public API + site 200 ; 215 tests Growth verts |
| Aucun appel externe | ✅ Endpoints internes uniquement |
| Aucun impact SEO | ✅ Aucun DOM public modifié |

## 3. Périmètre livré (10 phases)

| Phase | Livrable | Doc |
|-------|----------|-----|
| 1 | Audit global → Production Readiness Report | `00-Readiness.md` |
| 2 | Test Accounts (whitelist testeurs internes) | `02-Whitelist.md` |
| 3 | Canary Policy (INTERNAL_ONLY → GA) | `03-Canary.md` |
| 4 | Pipeline Validation (8 étapes chronométrées) | `01-Pipeline.md` |
| 5 | Telemetry Validation | `04-Telemetry.md` |
| 6 | Dashboard « Production Readiness » | `05-Dashboard.md` |
| 7 | Go/No-Go checklist | `06-Checklist.md` |
| 8 | Rollback Drill (< 30 s, isolé) | `07-Rollback.md` |
| 9 | Tests (100 %) | `08-Tests.md` |
| 10 | Go/No-Go + Certificat | `09-Go-NoGo.md`, `10-Rapport-Final.md` |

## 4. Architecture (module `growth-readiness`)

```
src/modules/growth-readiness/
  canary-policy.service.ts        # Phase 3 — le moteur sait dans quel mode il tourne
  pipeline-validation.service.ts  # Phase 4 — 8 étapes timées, ne lève jamais
  readiness.service.ts            # Phases 6-7 — matrice READY/WARNING/BLOCKED + checklist
  rollback-drill.service.ts       # Phase 8 — activation↔rollback isolé, < 30 s
  readiness-admin.controller.ts   # API /admin/growth/readiness (JWT + RBAC + MFA sur mutation)
  growth-readiness.module.ts
```

Le module est **100 % additif**, importé après `GrowthPlacementsModule` dans `app.module.ts`.
Il **réutilise** `PlacementService`, `FeatureDecisionService`, `RecommendationService`,
`GrowthConfigService`, `GrowthGovernanceService` — aucune logique dupliquée.

## 5. Verdict de readiness (calculé, live)

Le rapport dérive READY / WARNING / BLOCKED de l'existence des tables + de la configuration
d'amorçage. **Redis** et **BullMQ/Workers** sont en **WARNING** (non provisionnés — réserve
infra connue), tout le reste est **READY**, aucun **BLOCKED**.

→ **Verdict : `GO_WITH_RESERVES`** (voir `09-Go-NoGo.md` et le Certificat `10-Rapport-Final.md`).

## 6. Déploiement

- Backend `mazadtn-prod-backend:335` (build `f0-release-20260709-1506`) — patch runtime préservé.
- Admin `mazadtn-prod-admin:137` (build `exploitation-f12c-20260709-1507`) — page Readiness.
- **Pas de changement www** (rien à déployer côté public).
- CloudFront `E2HYH692MTPULH` invalidé `/*`.
