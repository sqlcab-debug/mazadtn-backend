# G2.1 — 05 · Dashboard (Growth Control Center)

Page **Placement Engine** ajoutée au Growth Control Center admin (onglet `growth-placements`).
Composant `GrowthPlacementsPanel`. LECTURE SEULE.

## APIs
- `/admin/growth/placements` (définitions + dashboard + stats)
- `/admin/growth/placements/history`, `/admin/growth/placements/preview?key=`

## Contenu (Phase 7)
- **5 KPI** : placements, résolutions, shown, fallback (+ rate), disabled.
- **Aperçu shadow** : sélecteur de placement + bouton « Résoudre (anonyme) » → affiche la
  décision (`disabled/shown/fallback`), variant, reason, source, items (JSON). Démonstration
  end-to-end **sans toucher le site public**.
- **Sources & couverture** : coverage, fallback rate, règles de variation, slots, par source.
- **Tables** : définitions de placements (feature_key, size, fallback), par placement
  (résolutions/shown/fallback/ms), historique récent.

Recherche/tri/pagination/export CSV+Excel/états. Badge « SHADOW · AUCUN AFFICHAGE ».

## Intégration G2.0
La page s'ajoute à la section « Growth » de la sidebar (entre Experiments et Feature
Management) et au dispatch `GROWTH_PANELS` — cohérente avec le Control Center existant.
