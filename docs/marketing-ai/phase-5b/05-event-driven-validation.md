# Phase 5B — 05 · Event-Driven Validation

## Activation (§19) — après scheduler stable
`eventDriven` testé via le `DirtyRegistry` réel (le composant que le listener alimente et que le cron `flushDirty` draine). `backfill` reste OFF.

## Burst (§20) — mesuré
- **100 événements** sur le même lot → `DirtyRegistry.size() = 1` → `dueForCapture = 1` → **1 snapshot agrégé** (pas 100). Debounce prouvé.

## Dirty marker / agrégation (§21)
- `markDirty` (n×) → **une** entrée dirty → capture agrégée → `markCaptured` → marker **effacé** → plus de capture avant la prochaine fenêtre (`DEFAULT_DEBOUNCE_WINDOW_MS`, 5 min).
- Redis **non requis** (registre mémoire).

## Recommandation
Event-driven est validé au niveau logique. En PROD initial, le runbook recommande **scheduler seul** d'abord, event-driven activé **seulement après** stabilité (§72).
