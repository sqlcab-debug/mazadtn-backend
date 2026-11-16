# Phase 5 — 14 · Production Activation Runbook (§86)

**La collecte temporelle N'EST PAS activée en production dans ce gate.** Ce runbook est la procédure séparée à suivre plus tard, sur autorisation explicite.

## Pré-requis
- Tous les tests Phase 5 verts (voir `12-test-report.md`).
- Flags encore OFF : `growth.temporalCollection.enabled/scheduler/eventDriven/backfill`.

## 1. Validation PREPROD
- Activer `enabled` + `scheduler` en PREPROD uniquement.
- Vérifier après 24–72 h : snapshots créés, AS-OF cohérent, aucune régression compteur inattendue, qualité majoritairement COMPLETE.

## 2. Contrôle rétention
- Confirmer `keepDays=730`, outcomes non supprimés. Vérifier qu'aucune purge n'efface de données de backtest.

## 3. Estimation de croissance DB
- Mesurer le **vrai** taux (snapshots/jour) en PREPROD → recalculer le stockage réel (remplacer les hypothèses de `08-retention-and-storage.md`).
- Vérifier la taille des index `(lot_id,captured_at)` etc.

## 4. Charge scheduler
- Mesurer la latence/temps de la capture batch (profil `2+N`) sur le volume réel de lots actifs.
- Ajuster l'intervalle (`DEFAULT_CAPTURE_INTERVAL_MS`) si nécessaire (centralisé — un seul endroit).

## 5. Observabilité
- Brancher les métriques (`temporal_snapshot_total`, `_failure_total`, `_latency`, `temporal_coverage_percent`, `temporal_quality_issue_total`).
- Alertes (réutiliser Growth Alerts, répétition+hystérésis+dedup) : `TEMPORAL_COLLECTION_STOPPED`, `SNAPSHOT_FAILURE_REPEATED`, `DATA_QUALITY_DEGRADED`, `COUNTER_REGRESSION`, `TEMPORAL_COVERAGE_GAP`.

## 6. Rollback
- `growth.temporalCollection.enabled=false` → arrêt immédiat de toute capture (no-op). Les tables restent (additives, sans impact métier). Aucune donnée métier touchée.

## 7. Recommandation PROD
- Si PREPROD stable + volume/coût acceptables → **READY FOR CONTROLLED PROD COLLECTION** (activer `enabled`+`scheduler`, garder `eventDriven` selon charge, `backfill` OFF).
- Sinon → **REMEDIATE**.

**Rappel** : même une fois la collecte activée, le ML reste OFF. La readiness ne passera à READY qu'après accumulation d'un historique réel suffisant (seuils GATE 6).
