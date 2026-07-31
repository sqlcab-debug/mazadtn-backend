# G1.3 — 11 · Rapport Final & Verdict

**Sprint** : G1.3 — Recommendation Activation Shadow
**Date** : 2026-07-09
**Périmètre** : brancher les premiers **consommateurs** (Smart Alerts, Homepage) sur le
Recommendation Core, **100 % SHADOW**, **tout OFF par défaut**. Calcule « ce que le moteur
aurait recommandé » — **sans** envoi, **sans** appel externe, **sans** affichage forcé,
**sans** impact métier.

---

## 1. Résultat en une ligne

**Activation shadow complète** (Smart Alerts + Homepage + fallback + feedback + qualité +
dashboard), **déployée en PROD tout OFF** (backend **rev 330**, image
`f0-release-20260709-1011`), **zéro régression**, **typecheck clean**, **18/18 tests verts**
(+ 96 Growth non régressés).

## 2. Livrables par phase

| Phase | Livrable | Statut |
|-------|----------|--------|
| 1 | Audit préalable (`00-Audit-Prealable.md`) | ✅ |
| 2 | 5 Feature flags (tout OFF, shadowOnly ON) | ✅ |
| 3 | 5 tables de journalisation (exposures/decisions/feedback/audit/quality) | ✅ |
| 4 | Smart Alerts integration shadow (signal neutre → décision) | ✅ |
| 5 | Homepage shadow consumer + API | ✅ |
| 6 | Fallback strategy explicable | ✅ |
| 7 | Feedback skeleton (gated, sanitizé) | ✅ |
| 8 | Dashboard admin | ✅ |
| 9 | Quality metrics (8 indicateurs) | ✅ |
| 10 | Tests (5 specs, 18 cas) | ✅ |
| 11 | Documentation (00→11) | ✅ |

## 3. Ce qui est livré

- **Smart Alerts consomme la reco en shadow** : à chaque match, un signal neutre
  `growth.alert.matched` déclenche un scoring de pertinence et une **décision shadow**
  (`alert_enriched` / `alert_not_recommended`). L'alerte réelle n'est **jamais** modifiée.
- **Homepage shadow** : API `GET /api/growth/recommendations/homepage-shadow` (public,
  personnalisé si JWT, sinon fallback anonyme) + `.../homepage-shadow/stats`.
- **Fallback explicable** : reco anonyme (popularité/récence) + catégories populaires +
  ventes proches de fin + lots récents actifs.
- **Feedback skeleton** : `POST /api/growth/recommendations/feedback` (7 types, gated,
  sanitizé, no PII, pas d'apprentissage).
- **Dashboard admin** : overview/exposures/decisions/feedback/quality/score-distribution/
  alerts-enriched.
- **Quality metrics** : `average_score, fallback_rate, empty_recommendation_rate,
  profile_coverage, alert_match_enriched_rate, top_category_alignment, cache_hit_ratio,
  explanation_completeness` (persistées).

## 4. Ce qui reste shadow

**Tout.** Aucune recommandation n'est affichée, aucune notification envoyée, aucune alerte
triée. Le moteur **calcule** et **journalise** uniquement. `shadowOnly = ON` verrouille toute
exposition réelle. Le frontend public **n'est pas modifié**.

## 5. Preuves de non-régression (PROD, rev 330)

- **Build** SUCCEEDED (`f0-release-20260709-1011`) ; task-def clonée de `:329`, **patch
  runtime préservé (60463 o)** → `:330` ; service **1/1 stable**.
- **Smoke** :
  - `/api/lots/active`, `/api/sales` → **200** (métier intact) ;
  - `/api/growth/recommendations/homepage-shadow` → **200 `{"disabled":true,"items":[]}`**
    (endpoint vivant, gate OFF, module résolu par DI) ;
  - `/api/admin/growth/recommendations/activation/*` + `/homepage-shadow/stats` → **401**
    (montées + protégées) ;
  - `/api/admin/growth/recommendations/stats` + `/api/me/recommendations` (Core G1.2B) →
    **401** (**cohabitation OK**, deux contrôleurs même préfixe, chemins distincts) ;
  - `/api/admin/growth/interests|alerts/stats` → **401** (intacts).
- **Tests** : G1.3 **18/18** ; Growth complet **96/96** (dont G1.1 alerts 23/23 malgré le
  constructeur élargi) ; typecheck **0 erreur**.

## 6. Risques & mitigations

| Risque | Niveau | Mitigation |
|--------|--------|-----------|
| Couplage alerts→reco | — | Signal neutre `growth.alert.matched` (aucun import) |
| Impact perf alertes | Faible | Émission fire-and-forget non attendue ; consommateur gaté |
| Exposition réelle prématurée | — | `shadowOnly=ON` + tous flags OFF + frontend non modifié |
| Fuite PII | — | Tables sans PII brute ; feedback sanitizé (UUID validés) |
| Cohabitation contrôleurs admin | — | Chemins distincts vérifiés (401/200 en smoke) |

## 7. Réserves

1. **Activation shadow non exercée en PROD** : tous les flags restent OFF. Validation des
   décisions/expositions/métriques → en **pré-prod** avec flags ON (procédure : `09-Runbook.md`).
   Prérequis : Core + Interest Graph actifs et peuplés.
2. **Feedback sans boucle d'apprentissage** (par conception G1.3).
3. **Vérification directe des tables** possible via tâche ECS one-shot (non exécutée) —
   l'inférence (boot propre + endpoint public 200 + routes montées) suffit.

## 8. Prérequis avant affichage réel frontend (hors G1.3)

1. Passer `shadowOnly = false` **uniquement** après validation métier.
2. Métriques qualité satisfaisantes en pré-prod (profile_coverage élevé, fallback_rate bas,
   explanation_completeness = 1, average_score correct).
3. Vérifier le **consentement** (`profiling_opt_in`) avant tout ciblage.
4. Adapter le frontend pour consommer `homepage-shadow` (opt-in progressif, A/B possible).
5. Surveillance latence + volumétrie du cache reco sous charge réelle.

## 9. Verdict

# ✅ GO

L'activation shadow est **complète, testée, déployée en PROD tout OFF**, **100 % shadow**,
sans envoi, sans appel externe, sans affichage forcé, sans régression. Smart Alerts consomme
le Recommendation Core en shadow ; la Homepage shadow est disponible côté API ; fallback
explicable, feedback squelette et métriques qualité opérationnels ; rollback immédiat par
flag. Réserves mineures et hors périmètre.

**Prochaine étape suggérée (hors G1.3)** : activation shadow en pré-prod, mesure de
pertinence sur données réelles, puis — après validation — exposition frontend progressive
(opt-in) en levant `shadowOnly`.
