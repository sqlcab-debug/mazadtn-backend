# ADR-001 — Attribution First / Last Touch (extensible multi-touch)

**Statut** : Accepté (Phase 0.5). **Date** : 2026-08-30.

## Contexte
Aucune attribution n'existait. Besoin de mesurer l'origine des visiteurs sans complexité prématurée.

## Décision
Modèle **first-touch + last-touch** stocké dans `growth_attribution_touch` (colonne `touch_type ∈ {first,last}`).
- **first** : inséré une seule fois par visiteur (index unique partiel `uq_growth_attribution_touch_first` + `ON CONFLICT DO NOTHING`) → un refresh ne crée pas de doublon.
- **last** : remplacé à chaque capture (delete + insert).
- Classification canal **déterministe** (`channel-classifier.ts`, fonction pure testée) : DIRECT/ORGANIC/PAID/EMAIL/SOCIAL/REFERRAL/UNKNOWN. Jamais de LLM.

## Alternatives écartées
- Multi-touch (linéaire/position-based) : reporté (BLUE) — sur-ingénierie sans volume de données.

## Conséquences
- Le schéma touch-based permet d'ajouter le multi-touch plus tard sans refonte (ajout de lignes `touch_type` intermédiaires).
- `AttributionConfidence` = UNKNOWN valide quand les données sont insuffisantes.
