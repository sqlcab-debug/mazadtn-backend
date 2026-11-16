# ADR-032 — Debounce event-driven

**Statut** : Accepté (Phase 5).

## Contexte
Capturer un snapshot à chaque pageview est ingérable ; le GATE 5 notait l'absence de debounce.

## Décision
Modèle « dirty marker » : les événements significatifs marquent un lot `dirty` (`DirtyRegistry` en mémoire, singleton). Un cron flush (5 min) capture au plus une fois par **fenêtre d'agrégation** (`DEFAULT_DEBOUNCE_WINDOW_MS`). Redis reste **optionnel** (jamais obligatoire). Décisions déterministes (`shouldCaptureAfterEvent`).

## Conséquences
- Un burst de N événements ⇒ 1 snapshot par fenêtre.
- Pas de dépendance Redis introduite.
- Gated `growth.temporalCollection.eventDriven.enabled` (OFF par défaut).
