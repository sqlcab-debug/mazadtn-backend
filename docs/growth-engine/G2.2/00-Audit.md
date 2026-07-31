# G2.2 — 00 · Audit

> **Objet** : préparer le montage du placement sur la Homepage publique en garantissant zéro
> changement visible et zéro risque.

## 1. Home.jsx (public, www build)

- `src/pages/Home.jsx` (415 lignes). Utilise `<SEO jsonLd={[schemaOrganization, schemaWebsite]}>`
  → le SEO est géré par un composant dédié ; un composant qui rend `null` n'a **aucun impact**.
- Structure du rendu : Carousel → « Nos ventes phares » (ou maintenance) → **bannière** →
  … Point d'insertion choisi : **entre « Nos ventes phares » et la bannière** (conteneur
  `max-w-[1480px] mx-auto px-3 sm:px-4`).

## 2. Placement Engine (G2.1, backend)

- `GET /api/growth/placements/homepage` → tous les placements homepage ; chacun `disabled=true`
  tant que OFF/control. `PlacementService` gate → FeatureDecision → Reco Core → fallback.

## 3. FeatureDecision (G1.4A)

- `homepage_recommended` : tant que l'expérience est **Draft** (ou trafic 0 %), FeatureDecision
  renvoie `control` → placement `disabled`.

## 4. GrowthPlacement (G2.1)

- Rend **`null`** quand `disabled`/loading/vide → aucun espace, aucun flash. Ne connaît ni le
  Reco Core, ni les expériences, ni les flags.

## 5. Risques & garanties

| Risque | Garantie |
|--------|----------|
| Espace vide | Composant rend `null` ; wrapper `div` sans padding vertical = 0 px |
| Erreur cassant la page | **Error boundary** `GrowthPlacementSafe` → `null` en cas d'erreur |
| Impact SEO | `null` = aucun DOM ; SEO géré par `<SEO>` inchangé ; fetch client-only |
| Appel direct Reco Core | Interdit : passe par `/api/growth/placements/*` |
| Changement visible | Expérience Draft/0 % → control → `null` |

## 6. Décisions

1. **Monter** `<GrowthPlacementSafe placementKey="homepage.recommended" />` (error boundary).
2. **Seeder** l'expérience `homepage_recommended` (Draft, 0 %) — inerte (FeatureDecision ne
   considère que `running`).
3. **Télémétrie** (impression/clic/scroll/visibilité/CTR/latence/fallback) émise **uniquement**
   quand affiché → aucune en prod (0 %).
4. **Dashboard** « Homepage Personalization » dans le Growth Control Center.
5. **Déployer** backend + admin + **www** — Homepage identique (composant invisible).

**Conclusion** : montage sûr, invisible, réversible par flag. Le passage 0 %→1 % ne nécessitera
aucun développement.
