# 04 — Marketing Content
Module `src/modules/marketing-content`. `MarketingContentService` : analyzeLot, generateContent (multicanal), generateVideoScript, getReadiness, listGenerations, listDrafts, approveDraft, rejectDraft. Gated `growth.ai.enabled` (+ `growth.ai.marketingContent.enabled`). Cost guard : ≤6 canaux, ≤3 variantes.
- **Lot Analysis** : summary, sellingPoints[], potentialConcerns[], targetProfiles[], marketingAngles[], missingInformation[], recommendedChannels[], contentRisks[], confidence.
- **Canaux** : facebook/instagram/tiktok/linkedin/seo/email — structures dédiées (headline/primaryText/cta/hashtags…). SEO via prompt SEO_CONTENT_V1 (le moteur `growth-seo` shadow reste intact — pas de moteur parallèle).
- **Video script** : hook + scenes[] + cta + closing (15/30/45s).
- **Variantes A/B/C** (factuel/urgence/pro). i18n fr/ar/en.
- **Content policy** (`content-policy.validator.ts`) : rejette prix incompatible, contact injecté, URL externe, claims non vérifiés, vide → status INVALID (jamais APPROVED auto).
- **Workflow** : DRAFT → REVIEW → APPROVED (« Approuvé — non publié ») / REJECTED. `approveDraft` ne publie RIEN. `regenerate` = nouvelle génération auditable.
- **Persistance** : `growth_ai_generation` (audit/coût/tokens/fingerprint) + `growth_marketing_content_draft` (contenu+status). Fingerprint = sha256(lot+prompt+langue+canal+type) pour dédup/cache.
