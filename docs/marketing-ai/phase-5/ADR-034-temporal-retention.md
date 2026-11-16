# ADR-034 — Rétention temporelle

**Statut** : Accepté (Phase 5).

## Décision
Politique de rétention explicite (`DEFAULT_RETENTION`) : conserver les snapshots des ventes actives jusqu'à l'outcome ; `keepDays = 730` (24 mois) après clôture ; **outcomes jamais supprimés**. Ne pas supprimer prématurément des données nécessaires aux futurs backtests. L'estimation de stockage s'appuie sur des **hypothèses explicites** (aucun volume réel inventé).

## Conséquences
- Les backtests GATE 6 futurs disposeront d'un historique suffisant.
- Le volume réel doit être remesuré en PREPROD (runbook §14) avant activation PROD.
- Rollback simple : flag OFF → arrêt de capture, tables conservées (additives).
