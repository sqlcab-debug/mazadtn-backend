# G2.2 — 04 · Dashboard (Homepage Personalization)

Page **Homepage Perso** ajoutée au Growth Control Center (onglet `growth-homepage`).
Composant `GrowthHomepagePanel`. LECTURE SEULE.

## APIs
- `/admin/growth/placements/homepage` → `{ placement, telemetry:{impressions,clicks,ctr,fallback,
  avgLatencyMs,avgDwellMs,byType}, recent }`
- `/admin/growth/experiments` → état de l'expérience `homepage_recommended`

## Contenu (Phase 6)
- **5 KPI** : impressions, clics, **CTR**, latence moyenne (+ dwell), fallback.
- **Expérience canary** : clé, statut, rollout %, feature, placement + rappel « Draft/0 % →
  control → null ».
- **Événements par type** (impression/visible/scroll/click/fallback).
- **Qualité** : utilisateurs touchés, CTR, latence, temps de visibilité, fallback.
- **Table Télémétrie récente** (date, type, variante, position, dwell, latence).

Export CSV/Excel, états. Badge « CANARY · 0 % ».

## En prod
Tout à 0 (canary 0 % → aucune impression). La page affiche des états vides honnêtes et l'état
de l'expérience (Draft / 0 %) — prête à observer le rollout dès son activation.

## Growth Control Center
14ᵉ page de la section « Growth » (après Placement Engine).
