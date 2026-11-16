# Phase 5C-PROD — 07 · Resume & Crash Recovery

## Resume (§6/§68)
`--resume --run-id <id>` reprend depuis `currentPhase` persisté. **Ne rejoue PAS** build/deploy/DDL/manual-capture (chaque étape est idempotente ou détecte sa complétion via les gates). Preuve : état à `CYCLE_2` → resume continue sans rejouer BUILD.

## Crash recovery (§58)
Au démarrage avec un état incomplet : si un canary était ACTIF et que la supervision ne peut être prouvée, la **première action** est de sécuriser (watchdog / vérif flags → kill si nécessaire) avant toute autre opération. Fail-safe par défaut = désactiver la collecte.

## Idempotence
- Snapshots : `ON CONFLICT DO NOTHING` (bucket) → pas de doublon à la reprise.
- Kill-switch : idempotent (rappel sûr).
- Aucun backfill synthétique des buckets manqués pendant une interruption (§54 gap réel = gap réel).

## Lock mono-runner (§59/§69)
`.lock` (runId+pid) ; un second runner refuse de démarrer (testé).
