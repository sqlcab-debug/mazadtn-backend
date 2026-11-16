# Phase 5 — 05 · Event Debounce

Code : `debounce.ts`, `temporal-dirty.registry.ts`, `temporal-events.listener.ts`, `temporal-collection.cron.ts`.

## Problème résolu (§10)
Le GATE 5 notait l'absence de debounce event-driven. Phase 5 le corrige : un **burst** d'événements ne produit qu'**un** snapshot par fenêtre d'agrégation.

## Modèle « dirty marker » (PUR, Redis OPTIONNEL — §10)
- `TemporalEventsListener` (`@OnEvent('growth.domain-event')`) marque le lot `dirty` (n'utilise que `lotId`, aucune PII).
- `DirtyRegistry` (en mémoire, singleton `TemporalDirtyRegistry`) agrège : 100 events sur un lot ⇒ 1 seule entrée `dirty`.
- Le cron `flushDirty` (`@Cron('0 */5 * * * *')`) capture les lots `dueForCapture` (dirty **et** hors fenêtre de debounce `DEFAULT_DEBOUNCE_WINDOW_MS`, 5 min), puis `markCaptured`.
- Redis n'est **jamais** requis (fallback mémoire). 

## Déterminisme
`shouldCaptureAfterEvent(lastCapture, window, now)` : `true` si jamais capturé ou hors fenêtre. Testé (§81) : 1ʳᵉ → true, +1 min → false, +6 min → true ; 100 events → 1 due ; après capture → 0 due (debounce).

## Gating
Actif seulement si `growth.temporalCollection.enabled` **et** `.eventDriven.enabled` (OFF par défaut).
