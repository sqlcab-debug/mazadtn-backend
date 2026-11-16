# Phase 5C-PROD — 06 · Heartbeat & Watchdog (perte de supervision)

## Problème (§30/§31/§66)
Un runner perdu ne doit JAMAIS laisser un canary PROD non supervisé. Fail-safe = désactiver la collecte temporelle (jamais le business).

## Mécanisme
- Le runner écrit `lastHeartbeatAt` dans l'état à chaque étape/cycle (§29).
- Un **watchdog séparé et léger** (`orchestrator.cjs --watchdog`) lit l'état ; si `isCanaryActive` ET heartbeat périmé au-delà de `heartbeatTimeoutMs` (défaut 15 min) → **EMERGENCY_KILL** (collector+scheduler OFF).
- Décision pure testée : `guards.shouldEmergencyKill(canaryActive, lastHeartbeatMs, now, threshold)`.

## Déploiement du watchdog (opérateur)
Planifier `--watchdog` toutes les ~5 min pendant la fenêtre de certification (cron opérateur, ou EventBridge→tâche ECS ponctuelle appelant le mode watchdog / l'API kill-switch). En PROD réel, le heartbeat/flags vivent en base (`app_settings`) → le watchdog lit la base, pas un fichier local.

## Frontière (§32)
Le watchdog ne pilote QUE `growth.temporalCollection.enabled` + `.scheduler.enabled`. Il ne touche jamais auth/catalogue/bid/DB/enchères.

## Preuve (local)
Test : canary actif + heartbeat vieux de 60 min → `--watchdog` → `EMERGENCY_KILL`, flags OFF. Canary inactif → aucun kill. Heartbeat frais → aucun kill.
