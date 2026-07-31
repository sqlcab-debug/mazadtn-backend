# G2.2 — 03 · Telemetry

> **Objet** : journaliser impression / clic / scroll / temps de visibilité / CTR / latence /
> fallback. Émise **uniquement** quand le placement est affiché (donc jamais en prod à 0 %).

## 1. Frontend (GrowthPlacement)

- **impression** : une fois, à l'affichage (+ `latencyMs` du fetch, `variant`).
- **visible** / **scroll (dwell)** : `IntersectionObserver` (seuil 40 %) → `visible` à
  l'entrée, `scroll` + `dwellMs` à la sortie/démontage.
- **click** : au clic sur un item (+ `itemId`, `position`).
- Envoi **fire-and-forget** via `navigator.sendBeacon` (sinon `fetch` keepalive) → ne bloque
  jamais l'UI, ne casse jamais la page.

## 2. Endpoint

`POST /api/growth/placements/telemetry` (**public**) — corps `{ placementKey, eventType,
variant?, itemId?, position?, dwellMs?, latencyMs? }`. **Gaté** : ignoré si
`growth.placements.enabled` OFF. **Sanitizé** : type ∈ liste blanche, UUID validés, pas de PII.

## 3. Stockage

`growth_placement_telemetry` (placement_key, subject_key, event_type, variant, item_id,
position, dwell_ms, latency_ms, created_at). `subject_key` = identifiant (jamais de donnée
personnelle).

## 4. Métriques dérivées (`summary`)

`impressions`, `clicks`, **CTR** = clicks/impressions, `fallback`, `users`,
`avgLatencyMs`, `avgDwellMs`, répartition par type. Exposé via
`GET /api/admin/growth/placements/homepage`.

## 5. En prod (canary 0 %)

Le placement est `disabled` → le composant rend `null` → **aucune** impression, **aucun**
appel télémétrie. Les compteurs restent à 0. La télémétrie ne s'activera qu'au rollout.

## 6. Sûreté

- Aucun appel externe (endpoint interne).
- `sendBeacon` non bloquant ; erreurs avalées.
- Backend gaté + sanitizé + ne lève jamais.
