# G2.1 — 02 · Homepage Shadow

> **Objet** : API shadow que le frontend peut appeler. Si FeatureDecision == control →
> `disabled=true`, aucun changement visuel.

## 1. Endpoint

`GET /api/growth/placements/homepage` (**public**) → résout **tous** les placements homepage :
```json
{ "scope": "homepage", "shadow": true, "placements": {
    "homepage.hero":        { "disabled": true, "items": [], "reason": "platform_off", ... },
    "homepage.recommended": { "disabled": true, "items": [], ... },
    "homepage.trending":    { ... }, "homepage.recent": { ... }, "homepage.popular": { ... }
} }
```

## 2. Contexte

Personnalisé si un JWT valide est présent (userId + segments chargés depuis
`growth_user_segments`), sinon **anonyme**. Jamais d'`userId` accepté depuis la requête.
Query optionnelle : `language`, `device`, `region`, `country`, `anonId`.

## 3. Comportement en prod (flags OFF)

Chaque placement renvoie `disabled=true`, `items=[]` → le composant frontend rend `null` →
**aucun changement visuel**. C'est la garantie « aucun affichage réel tant que OFF ».

## 4. Autres portées

- `GET /api/growth/placements/category/:id` → `category.recommended`
- `GET /api/growth/placements/sale/:id` → `sale.related`
- `GET /api/growth/placements/search` → `search.recommended`

## 5. Frontend (préparé, non monté)

`usePlacement(key)` + `<GrowthPlacement placementKey>` : appellent cette API et rendent
`null` tant que `disabled`. **Non montés** sur la Homepage publique en G2.1 (zéro risque). Le
montage sera un ajout d'une ligne quand le rollout est décidé (cf. `06-Frontend.md`).
