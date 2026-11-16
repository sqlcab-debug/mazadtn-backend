# Phase 5C — 13 · PROD Config Recommendation (PROPOSITION, NON APPLIQUÉE)

> **Base de mesure honnête** : ces valeurs dérivent du soak **local éphémère** Phase 5B (fixtures, avance de temps simulée), **PAS** d'un soak temps-réel sur PREPROD managé. Elles restent des **propositions à confirmer** par le vrai soak Phase 5C. Non appliquées (§53/§67).

| Paramètre | Recommandation | Base |
|---|---|---|
| Cadence scheduler | **30 min** (`@Cron('0 */30 * * * *')`) | latence mesurée ~2,4 ms/lot → marge large |
| Batch | tous lots actifs/à venir (profil 2+N) | pas de N+1 (local) |
| Debounce window | **5 min** | burst 100→1 validé (local) |
| Rétention | **24 mois** ; outcomes jamais supprimés | couvre plusieurs cycles de backtest |
| Alertes | minOccurrences **3**, hystérésis **24 h**, dedup (entity,type) | logique GATE 5 réutilisée |
| Mode initial PROD | **COLLECTION ONLY, scheduler seul** ; event-driven OFF ; backfill OFF ; ML OFF | §54 |

## Kill criteria PROD (§56) — seuils d'arrêt immédiat
Arrêt (kill-switch flags) si : `duplicate > 0` · `PII > 0` · collecteur bloque le métier · lock DB inattendu · `failure rate > 2 %` sur une fenêtre · croissance DB non bornée (au-delà de ~2× la projection) · régression critique.

## À confirmer par le soak réel (Phase 5C, après PREPROD managé)
Cadence réelle vs charge, drift scheduler, P95 cycle, croissance DB réelle (data+index+overhead), locks/deadlocks, comportement sur restart réel, alertes runtime.
