# PV 2.0 — Déploiement contrôlé : Audit Phase 1-2 + Gate 1

Date (UTC) : 2026-08-03 ~11:49
Auteur : audit automatisé (read-only sur AWS ; aucune modif prod)

## État initial (Phase 1)

| Élément | Valeur |
|---|---|
| Compte AWS | 814383264208 (eu-west-3) |
| Cluster | `mazadtn-prod-cluster` |
| Service | `mazadtn-prod-backend` — ACTIVE, 1/1 sain, rollout COMPLETED |
| Task definition active | `mazadtn-prod-backend:431` |
| Image | `…/mazadtn/prod/backend:dunning-20260727-163652` |
| Launch type | FARGATE (awsvpc), 512 CPU / 1024 Mo |
| Déploiement | ROLLING, min 100 % / max 200 %, **circuit breaker + rollback activés**, grâce 180 s |
| Target group | `mazadtn-prod-backend-tg` (container `backend`:3000) |
| Health check | ALB (pas de healthCheck conteneur) ; Dockerfile HEALTHCHECK `/health` |
| Boot | entryPoint Docker `dumb-init --` + **command task def = patch runtime (17 Ko)** |
| Sauvegarde | `reports/ecs-task-definition-before-pv2-20260803-114926.json` (clé privée caviardée) |

## Mécanisme du patch runtime

`command = sh -c "` (4 blobs gzip+base64) :
1. `> /app/dist/modules/legal-documents/legal-documents.controller.js`
2. `> /app/dist/modules/security/guards/mfa-enforcement.guard.js`
3. `mkdir -p …/templates && > …/legal-documents/templates/pv-bilingual.template.html`
4. `> /tmp/patch.js && node /tmp/patch.js`
`" && node dist/main.js`

## Cartographie & décision (Gate 1)

| Bloc | Cible | Objet du patch | Présent en source ? | Décision |
|---|---|---|---|---|
| blob1 (partie A) | controller `findAll` | self-filter huissier (ses PV) | ✅ oui (ctrl src l.55-57) | retirer |
| **blob1 (partie B)** | controller `verifyByToken` | **page HTML de vérification bilingue** | ❌ **NON (source renvoyait du JSON)** | **PORTÉ EN SOURCE** puis retirer |
| blob2 | `mfa-enforcement.guard.js` | guard MFA (ancien : bypass global si `MFA_BYPASS_DEMO_ACCOUNTS=true`) | ✅ source PLUS STRICTE (P0-4, allowlist) | retirer (source supersède) |
| blob3 | `pv-bilingual.template.html` | ancien template PV | ✅ PV 2.0 en source (+ copy-assets) | **retirer (obligatoire pour livrer PV 2.0)** |
| blob4/p1 | pdf-generation.js | placeholder `{{ACTOR_NAME}}` | ✅ source | retirer |
| blob4/p2 | legal-document.js | nom acteur via `users` | ✅ source (`loadActorIdentity`) | retirer |
| blob4/p3,p4,p3b,p4b | sales/lots controllers | rôles BAILIFF/auctioneer | ✅ source (`@Roles` + alias) | retirer |
| blob4/faf5 | sales.controller `findAllForAdmin` | scoping huissier→ses ventes | ✅ source (`findAll`+`getBailiffSaleIds`) | retirer |
| blob4/pSupAccess | sales.service | UNION périmètre superviseur | ✅ source (`getSupervisorSaleIds` + linkedBailiffUnion) | retirer |

## Correctif manquant intégré (Gate 1)

- **Page HTML de vérification** portée dans `src/modules/legal-documents/legal-verification-page.ts`
  (rendu identique au live, aucun changement fonctionnel), câblée dans
  `legal-documents.controller.ts` (`verifyByToken` → `@Res()` + CSP identique).
- Tests ajoutés (contrôleur) : page valide/invalide, en-têtes, CSP, contenu bilingue, hash, zéro placeholder.
- Build : PASS. Tests legal-documents : 41/41. Suite complète : 1068/1070 (2 échecs = benchmarks perf `commission-perf.spec.ts`, indépendants, sensibles à la charge machine).

## Blocages restants (PRÉREQUIS NON SATISFAITS)

1. **Bascule sécurité MFA.** Retirer blob2 active la politique source (P0-4). Env prod :
   `MFA_BYPASS_DEMO_ACCOUNTS=true`, allowlist `demo@mazadtn.com`, `NODE_ENV=prod`.
   → Aujourd'hui la MFA est **désactivée pour tous** (patch). Avec la source, seul
   `demo@mazadtn.com` conserve le bypass ; **tout autre huissier/admin sans MFA enrôlée
   recevrait 428 sur les actions critiques** → risque de verrouillage opérationnel.
   Nécessite décision explicite + vérification de l'enrôlement MFA des comptes privilégiés.
2. **Revue humaine du correctif verify-HTML** (endpoint public) avant mise en prod.
3. **Historique de 2 déploiements rebuild échoués** (`Cannot find module '/app/dist/main.js'`,
   auto-rollback). Stratégie retenue : image auto-suffisante + task def SANS patch (CMD Docker
   `node dist/main`). À valider par un build CodeBuild réel + test local avant bascule.
4. **`PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium`** (env) ≠ Dockerfile (`/usr/bin/chromium-browser`).
   À vérifier dans l'image candidate (sinon PV retombe en PDFKit, sans arabe).

## VERDICT

**STOP AVANT DÉPLOIEMENT — PRÉREQUIS NON SATISFAITS.**
Aucune image construite, aucune task def créée, aucun changement du service ECS.
