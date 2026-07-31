# G1.3 — 01 · Architecture (Recommendation Activation Shadow)

> **Objet** : brancher les premiers **consommateurs** (Smart Alerts, Homepage) sur le
> Recommendation Core, **100 % SHADOW**, **tout OFF par défaut**. Calcule « ce que le moteur
> aurait recommandé » sans rien afficher ni envoyer.

## 1. Vue d'ensemble

```
Smart Alerts (G1.1) --emit 'growth.alert.matched'--> AlertsShadowConsumerService
                                                        │ gate: activation + alerts
                                                        └─> reco.recommend() → DÉCISION shadow

Homepage (API shadow) --> RecommendationHomepageShadowService
   │ gate: activation + homepage
   ├─ user avec profil  → reco.recommend()            (personnalisé)
   ├─ user sans profil  → FallbackService             (repli explicable)
   └─ anonyme           → reco.recommendAnonymous()    (repli anonyme)
                          └─> EXPOSITIONS shadow (si exposure ON)

Feedback (API) --> FeedbackService (squelette, gated, sanitizé)
QualityMetricsService --> métriques qualité (persistées)
Dashboard admin --> expositions / décisions / feedback / qualité
```

## 2. Découplage (aucun couplage nouveau)

- Smart Alerts **émet** un signal neutre `growth.alert.matched` (bus in-process,
  fire-and-forget) ; il **n'importe rien** de la reco. Le consommateur **écoute**.
- Le module d'activation **importe** le Recommendation Core (`RecommendationService`,
  exporté) et l'Interest Graph (lecture) — **jamais** l'inverse.
- Le métier reste totalement à l'écart.

## 3. Ce que le moteur calcule (sans rien changer)

Pour chaque contexte : **quelles** recommandations auraient été affichées, **à qui**,
**pourquoi** (explication), **avec quel score**, **à quel rang** — écrit dans
`growth_recommendation_exposures` / `..._decisions`. Aucune modification de l'expérience
utilisateur en production.

## 4. Feature flags (tout OFF ; shadowOnly ON = sécurité)

| Flag | Défaut | Rôle |
|------|--------|------|
| `growth.recommendations.activation.enabled` | OFF | Master activation |
| `growth.recommendations.alerts.enabled` | OFF | Consommation Smart Alerts |
| `growth.recommendations.homepage.enabled` | OFF | Consommation Homepage shadow |
| `growth.recommendations.shadowOnly` | **ON** | Verrou shadow (aucune exposition réelle) |
| `growth.recommendations.exposure.enabled` | OFF | Journalisation des expositions |

Prérequis implicites : `growth.enabled` + `growth.recommendations.enabled` (Core) + idéalement
`growth.interests.enabled` (profils). OFF → chaque consommateur sort immédiatement.

## 5. Composants

| Composant | Rôle |
|-----------|------|
| `AlertsShadowConsumerService` | Écoute les matches d'alerte → décision shadow |
| `RecommendationHomepageShadowService` | Recos Homepage (perso / fallback / anonyme) |
| `FallbackService` | Repli explicable (populaire/récent/proche fin) |
| `ExposureLogService` | Journalise expositions & décisions |
| `FeedbackService` | Squelette de feedback (gated, sanitizé) |
| `QualityMetricsService` | Métriques qualité (persistées) |
| `ActivationDashboardService` | Observabilité admin |

## 6. Persistance (5 tables `growth_recommendation_*`, additives)

`exposures, decisions, feedback, activation_audit, quality_metrics`. DDL idempotent au boot,
vides tant que OFF, **aucune PII brute**.

## 7. Contraintes absolues respectées

Tout OFF · Shadow uniquement · aucun email/SMS/push/WhatsApp · aucun Meta/GA4/Brevo · aucun
impact enchères/paiements/légal · aucun affichage forcé frontend · rollback immédiat par flag.
