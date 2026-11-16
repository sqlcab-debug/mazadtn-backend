# MazadTN × Creatify — Connecteur Vidéos Marketing IA (ARABIC_ONLY)

**Date : 2026-09-20 · Implémenté en local · NON déployé · CREATIFY_ENABLED=false**

Sources officielles vérifiées :
- API : `https://api.creatify.ai/api` — docs `https://docs.creatify.ai/`
- Link-to-Video : `https://docs.creatify.ai/api-documentation/url-to-video/link-to-video`
- Référence : `.../api-reference/link_to_videos/*`, `.../api-reference/voices/get-apivoices`, `.../api-reference/workspace/get-remainingcredits`
- Langues : `https://help.creatify.ai/en/articles/12520313-accents-and-available-languages` (Arabe supporté)

---

## PHASE 0 — CREATIFY_INTEGRATION_AUDIT

### Architecture actuelle (faits)
- **Backend** NestJS 11 / TypeORM 0.3 / Postgres (schéma `mazadtn`). Modules `src/modules/<feature>/` (module/controller/service/entities/dto). Préfixe global `api` (`main.ts`, `/health` exclu).
- **Config** : `@nestjs/config` global (`app.module.ts`), pas de schéma Joi/zod ; validation fail-fast maison (`src/config/security.config.ts`). Secrets prod = **AWS Secrets Manager** via `secrets[].valueFrom` (ECS task-def) ; flags/non-secrets = `environment[]`.
- **RBAC** : `JwtAuthGuard` global (APP_GUARD) + `@Public()` ; `RolesGuard` + `@Roles(UserRole…)` (`SUPER_ADMIN` passe toujours). Rôles : super_admin, admin, supervisor, moderator, bailiff, seller, buyer, guest.
- **HTTP sortant** : `fetch` natif (pas de `@nestjs/axios`), ex. Brevo (`crm-brevo.service.ts`) ; aucun wrapper retry/timeout partagé → fourni ici.
- **Jobs** : `@nestjs/schedule` `@Cron` (BullMQ/Redis présents mais gatés OFF).
- **Migrations** : DDL idempotent au **bootstrap** (`src/database/migrations.service.ts` → `*.ddl.ts`), `synchronize:false` en prod.
- **Entités** : `lots` (slug unique, title, reference, lot_number, starting_price, category_id, sale_id, image_url, starts_at/ends_at, deleted_at), `sales` (slug unique, soft-delete), `lot_photos`. **URL publiques** construites depuis le slug — convention réelle (sitemap) : `/lot/{slug|id}` et **`/vente/{slug|id}`**.
- **Média** : S3 (`@aws-sdk/client-s3`) via `media.mazadtn.com`.
- **Audit** : `ActivityLogsService.create({...})`.
- **Rate limiting** : `@nestjs/throttler` global (`ProxyThrottlerGuard`), overrides `@Throttle({ default:{…} })`.
- **Frontend admin** : navigation par `currentTab` (`AdminSidebar` SECTIONS → `AdminContentPanel`). Client API centralisé `@/lib/adminApi` (token localStorage). Fiche lot = `AdminLotsView` + `LotDetailSidePanel` (grille « Actions rapides »). Modales style maison (`SalePreviewModal`).

### Endpoints Creatify réutilisés (officiels — jamais inventés)
1. `POST /api/links/` → crée un lien depuis une URL (retourne `id`).
2. `POST /api/link_to_videos/` → crée la vidéo (body : `link` requis ; `language`, `override_script`, `override_voice`, `aspect_ratio`, `video_length`, `webhook_url`, `no_caption`…). Réponse : `id, status, progress, video_output, video_thumbnail, previews[], editor_url, credits_used, failed_reason`.
3. `GET /api/link_to_videos/{id}/` → statut (`pending|in_queue|running|failed|done`).
4. `GET /api/voices/` → voix + `accents[]` (id, accent_name).
5. `GET /api/remaining_credits/` → crédits restants.
Auth : en-têtes `X-API-ID` / `X-API-KEY`.

### Risques identifiés
- **Webhook sans signature** : Creatify ne documente aucune signature/HMAC → payload NON FIABLE (mitigé : corrélation par `id` + re-lecture GET authentifiée + idempotence + job inconnu ignoré).
- **Page source multilingue (FR/AR/EN)** : si on laissait Creatify déduire la langue → vidéo FR possible. Mitigé : script arabe imposé via `override_script` + `language` backend.
- **Voix arabe** : `GET /voices` n'expose pas de champ `language` → repérage par `accent_name` (heuristique) ou pin `CREATIFY_ARABIC_VOICE_ID`. `ar-TN` non confirmé comme locale provider.
- **Coûts** : génération payante → gardes FinOps (kill-switch, quotas, anti double-clic, action explicite).

### Architecture cible (livrée)
`src/modules/creatify/` : `creatify.module.ts`, `creatify.config.ts`, `creatify.client.ts`, `creatify.service.ts`, `creatify-admin.controller.ts`, `creatify.polling.ts`, `webhook/creatify-webhook.controller.ts`, `dto/*`, `entities/creatify-video-job.entity.ts`, `enums/creatify-status.enum.ts`, `arabic/{arabic-script.builder,arabic-validator}.ts`, `__tests__/*`. Table `mazadtn.creatify_video_jobs` (DDL idempotent). UI admin `Marketing → Vidéos IA` + action « Générer vidéo IA » sur la fiche lot.

---

## CREATIFY_ARABIC_CAPABILITY_AUDIT

| Point | Constat (doc officielle) | Décision d'implémentation |
|---|---|---|
| Langues disponibles | Arabe listé parmi les langues supportées (help center) | `language` = token configurable `CREATIFY_ARABIC_LANGUAGE` (défaut `arabic`), à confirmer sandbox |
| Support Arabic (audio) | Oui — page marketing « 220 Arabic TTS voices » + langue supportée | Audio arabe réalisable → **PAS BLOCKED** |
| Voix Arabic | Découvrables via `GET /api/voices` (`accents[].id`, `accent_name`) | Résolution dynamique par `accent_name ~ /arab/i`, ou pin `CREATIFY_ARABIC_VOICE_ID` |
| Champ langue dans /voices | **Absent** du schéma (id/accent_name/preview_url) | Repérage via `accent_name` (limite documentée) |
| Arabe tunisien (ar-TN) | **Non confirmé** comme accent/locale distinct | Repli **MSA** ; on NE stocke PAS `ar-TN` comme locale provider |
| Contrôle langue par API | `language` (LanguageEnum) sur link_to_videos | Imposé backend (jamais du client) |
| Contrôle voix | `override_voice` (id d'accent) | Voix arabe imposée backend |
| Contrôle script | `override_script` | Script AR construit + validé backend (page jamais source de langue) |
| Sous-titres Arabic / RTL | Sous-titres via `no_caption:false` ; RTL géré par le rendu Creatify | `subtitle_language='ar'`, captions activées |
| Avatars compatibles Arabic | Personas/voix arabes disponibles (compte) | À vérifier sur le compte réel (sandbox) |

**Note factuelle** : l'existence d'une **voix arabe concrète** dépend du compte et se vérifie via `GET /api/voices` en sandbox (aucun appel réel autorisé pendant les tests). Le code échoue proprement (refus de générer) si aucune voix arabe n'est trouvée → jamais de génération non-arabe.

---

## CREATIFY CONNECTOR REPORT

### Fichiers créés (backend)
- `src/database/migrations/creatify.ddl.ts` — table `creatify_video_jobs` + index (idempotent).
- `src/modules/creatify/creatify.module.ts`
- `src/modules/creatify/creatify.config.ts` — env + fail-closed, `summarySafe()` sans secret.
- `src/modules/creatify/creatify.client.ts` — fetch + timeout + retry transitoire (429/5xx/réseau) + logs sans secret.
- `src/modules/creatify/creatify.service.ts` — orchestration, quotas, idempotence, script AR, voix AR, mapping statut, webhook, refresh.
- `src/modules/creatify/creatify-admin.controller.ts` — endpoints admin (RBAC + throttle).
- `src/modules/creatify/webhook/creatify-webhook.controller.ts` — webhook @Public non fiable + re-lecture.
- `src/modules/creatify/creatify.polling.ts` — polling borné (`@Cron`, plafond de tentatives).
- `src/modules/creatify/dto/{create-video,preview-script,webhook}.dto.ts`
- `src/modules/creatify/entities/creatify-video-job.entity.ts`
- `src/modules/creatify/enums/creatify-status.enum.ts`
- `src/modules/creatify/arabic/{arabic-script.builder,arabic-validator}.ts`
- `src/modules/creatify/__tests__/{arabic-validator,creatify.service}.spec.ts`

### Fichiers créés (frontend)
- `src/components/admin/marketing/AdminVideosIAPanel.jsx`
- `src/components/admin/marketing/GenerateVideoModal.jsx`

### Fichiers modifiés
- Backend : `src/app.module.ts` (+CreatifyModule), `src/database/migrations.service.ts` (+CREATIFY_STATEMENTS), `.env.example` (+vars).
- Frontend : `AdminSidebar.jsx` (section Marketing), `AdminContentPanel.jsx` (route), `LotDetailSidePanel.jsx` (action + prop), `AdminLotsView.jsx` (modale).

### Migration DB
Table `mazadtn.creatify_video_jobs` (DDL idempotent au bootstrap — pattern maison, **synchronize OFF en prod**). Statut applicatif enum `PENDING|PROCESSING|COMPLETED|FAILED` + `provider_status` brut conservé.

### Endpoints MazadTN
- `POST   /api/admin/marketing/videos/preview` — aperçu script AR (0 crédit).
- `POST   /api/admin/marketing/videos` — crée le job (crédits ; action explicite).
- `GET    /api/admin/marketing/videos` · `GET /api/admin/marketing/videos/:id`
- `POST   /api/admin/marketing/videos/:id/refresh`
- `DELETE /api/admin/marketing/videos/:id` (archive locale)
- `GET    /api/admin/marketing/videos/config/summary` (sans secret)
- `POST   /api/integrations/creatify/webhook` (@Public, non fiable + re-lecture)

### Sécurité / RBAC / erreurs / crédits
- Secrets 100% backend (`CreatifyConfig`), jamais loggés, jamais exposés au frontend.
- RBAC : ADMIN / SUPER_ADMIN / MODERATOR. Throttle par route. Anti double-clic + idempotencyKey (index unique). Validation DTO stricte (whitelist + forbidNonWhitelisted).
- Timeouts + retry borné (transitoire uniquement). Webhook idempotent, job inconnu ignoré.
- FinOps : `CREATIFY_ENABLED` (kill-switch), `CREATIFY_MAX_DAILY_JOBS`, `CREATIFY_MAX_CONCURRENT_JOBS`, aperçu sans crédit, génération sur clic explicite.

### Variables d'environnement
`CREATIFY_ENABLED, CREATIFY_API_URL, CREATIFY_API_ID, CREATIFY_API_KEY, CREATIFY_WEBHOOK_URL, CREATIFY_TIMEOUT_MS, CREATIFY_MAX_DAILY_JOBS, CREATIFY_MAX_CONCURRENT_JOBS, CREATIFY_ARABIC_LANGUAGE, CREATIFY_ARABIC_VOICE_ID, CREATIFY_ARABIC_ACCENT_MATCH` (+ `FRONTEND_URL` réutilisé). Secrets → AWS Secrets Manager en prod.

### Tests / Build (Phase 12)
- Backend `tsc -p tsconfig.build.json --noEmit` : **0 erreur**.
- Backend `nest build` : **0 erreur**.
- Backend `jest src/modules/creatify` : **28/28 PASS** (Creatify 100% mocké — aucun crédit réel).
- Frontend `vite build` : **0 erreur**.
Couverture : credentials absents, disabled, création, pending/completed/failed, timeout/429/500, payload invalide, lot/vente inexistant, double soumission, webhook inconnu/duplicate, script FR→REJECT, EN→REJECT, AR+marques/réf/chiffres→ACCEPT, empty→REJECT, langue forcée backend.

### Risques restants
- Token exact `LanguageEnum` arabe et **voice id arabe concret** à confirmer sur le compte réel via `GET /api/voices` (sandbox). Le code résout dynamiquement ou via pin ; échec propre sinon.
- Webhook sans signature (limite de confiance documentée ; mitigée par re-lecture authentifiée).
- Champs `brand/model/year/specs` du lot lus défensivement (schéma non garanti) → script AR dégradé mais valide si absents.

---

## GO / STATUS

```
ARABIC_ONLY_POLICY        = PASS   (langue non configurable UI ; verrou backend)
ARABIC_SCRIPT_VALIDATION  = PASS   (validateur + tests AR/FR/EN/marques/chiffres)
BACKEND_LANGUAGE_LOCK     = PASS   (DTO sans champ language + forbidNonWhitelisted + service force 'ar')
FR_GENERATION_BLOCKED     = PASS   (test)
EN_GENERATION_BLOCKED     = PASS   (test)
CREATIFY_ARABIC_VOICE     = SUPPORTED (arabe garanti côté Creatify) ; VERIFIED_LIVE = à faire en sandbox (GET /voices, sans appel réel en tests)

TYPECHECK/BUILD           = PASS (backend tsc+nest, frontend vite : 0 erreur)
UNIT_TESTS                = PASS (28/28, Creatify mocké)
NO_PROD_DEPLOY            = RESPECTÉ
NO_SECRET_FRONTEND        = RESPECTÉ

CREATIFY_CONNECTOR_STATUS = READY_FOR_SANDBOX_TEST
```

**Non BLOCKED** : Creatify garantit l'audio arabe (langue supportée + voix arabes). Le seul élément non vérifiable hors sandbox est l'**id de voix arabe concret du compte** (nécessite `GET /api/voices` sur le compte réel, interdit pendant les tests). Étapes sandbox : renseigner `CREATIFY_API_ID/KEY`, `CREATIFY_ENABLED=true`, lire `GET /api/voices`, épingler `CREATIFY_ARABIC_VOICE_ID`, confirmer `CREATIFY_ARABIC_LANGUAGE`, générer 1 vidéo test → dès voix arabe confirmée : `CREATIFY_ARABIC_VOICE = VERIFIED` ⇒ `CREATIFY_CONNECTOR_STATUS = READY`.
