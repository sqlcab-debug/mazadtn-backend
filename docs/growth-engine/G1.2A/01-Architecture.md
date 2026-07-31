# G1.2A — 01 · Architecture (Interest Graph Engine)

> **Objet** : **source unique de vérité** des centres d'intérêt utilisateurs. Calcule des
> **profils d'intérêt dynamiques** entièrement en arrière-plan, **sans aucune UI imposée**,
> **sans impact perf**, **sans modifier les workflows métier**. 100 % **SHADOW**.

## 1. Position dans l'architecture

```
[métier] --emitGrowth()--> EventEmitter2 ('growth.domain-event')
        |                |                |                    |
 (G1.0) Wiring   (G1.1) Alerts   (G1.2A) InterestsShadowListener
                                          |  gate growth.enabled + growth.interests.enabled
                                          v
                              InterestSignalService  →  InterestScoreService
                                 (extrait signaux)      (scores 0→100 + decay + profil)
                                          |                         |
                                    WeightsService            SegmentEnrichmentService
                                 (poids configurables)     (segments SHADOW → G0.3)
                                          └──── growth_interest_* (SHADOW) ────┘
```

- **4ᵉ écouteur** du bus neutre (après wiring G1.0, alerts G1.1). Indépendant, gaté à part.
- Alimenté **uniquement** par les **10 événements G1.0** (aucun nouvel événement).
- Le métier n'importe **rien** de ce module → **découplage total**.

## 2. Objectif stratégique

Devient **la** source des intérêts : tous les futurs modules (Recommendations, CRM, SEO, IA,
Smart Alerts, Product Feed, Analytics) **consommeront ce profil** au lieu de recalculer
leurs propres scores. Aucun module ne doit réimplémenter sa propre logique de profilage.

## 3. Contrainte absolue respectée

| Exigence | Mise en œuvre |
|----------|---------------|
| Totalement asynchrone | Écouteur `@OnEvent(async)` non attendu par `emit()` métier |
| Alimenté uniquement par événements G1.0 | 10 sources, aucun nouvel événement |
| Derrière Feature Flags | `growth.enabled` + `growth.interests.enabled` (OFF défaut) |
| Shadow Mode uniquement | N'écrit que `growth_interest_*` (+ segments G0.3), `shadow=true` |
| Sans IA générative | Scoring déterministe (decay + saturation), zéro modèle génératif |
| Sans appel externe | Aucune sortie réseau |
| Sans modifier les données métier | Lecture seule du métier (contexte de lot) |

## 4. Composants

| Composant | Rôle |
|-----------|------|
| `InterestsShadowListener` | Écoute le bus, double gate, délègue |
| `InterestSignalService` | Dérive les signaux d'un événement (Phase 3) |
| `WeightsService` | Poids & paramètres **configurables** (jamais codés en dur) |
| `InterestDecayService` | Décroissance temporelle + normalisation 0→100 (pur) |
| `InterestScoreService` | Scoring, profil, recalcul reproductible (Phase 4) |
| `SegmentEnrichmentService` | Segments SHADOW → `growth_user_segments`/`growth_segments` |
| `InterestsCron` | Décroissance automatique quotidienne (gaté) |
| `InterestsDashboardService` | Agrégats admin (lecture seule) |

## 5. Feature flags (tout OFF par défaut)

| Flag | Défaut | Effet |
|------|--------|-------|
| `growth.enabled` | OFF | Master Growth |
| `growth.interests.enabled` | OFF | Master Interest Graph. OFF → listener + cron inertes |

## 6. Persistance (7 tables `growth_interest_*`, additives, sans FK dure)

`profiles, scores, events, history, weights, snapshots, audit`. DDL idempotent au boot
(`growth-interests.ddl.ts`), poids **seedés** (configurables ensuite). Détail : `03-Scoring.md`.

## 7. Livrable

Chaque utilisateur possède un **profil d'intérêt dynamique** (top catégories/villes/vendeurs,
budget, niveau d'activité, segments, scores 0→100 par dimension), utilisable par les futurs
modules — **sans** modifier l'expérience utilisateur ni envoyer de communication.
