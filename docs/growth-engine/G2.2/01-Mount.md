# G2.2 — 01 · Mount (montage Homepage)

> **Objet** : monter le composant sur la Homepage sans aucun changement visible.

## 1. Composant monté

Dans `src/pages/Home.jsx`, entre « Nos ventes phares » et la bannière :
```jsx
{!maintenanceOn && (
  <div className="max-w-[1480px] mx-auto px-3 sm:px-4">
    <GrowthPlacementSafe placementKey="homepage.recommended" title="Recommandé pour vous" />
  </div>
)}
```

- `GrowthPlacementSafe` = **error boundary** autour de `GrowthPlacement`. Toute erreur →
  `null` → **la Homepage n'est jamais impactée**.
- `GrowthPlacement` rend `null` tant que `disabled`/loading/vide.
- Le wrapper `div` n'a **pas** de padding vertical → 0 px de haut quand le composant est `null`
  → **aucun espace vide**.

## 2. Contrat du composant

Il consomme **uniquement** `GET /api/growth/placements/homepage`. Il ne connaît :
- **NI** le Recommendation Core (appel interdit),
- **NI** les expériences,
- **NI** les flags.

Tout est décidé côté backend par le Placement Engine + FeatureDecision.

## 3. Comportement en prod

Expérience `homepage_recommended` en **Draft / 0 %** → FeatureDecision `control` → placement
`disabled` → composant `null` → **Homepage identique**, aucune impression, aucune télémétrie.

## 4. Passage au rollout (aucun développement)

Le composant est déjà monté. Pour afficher à 1 % :
1. Passer l'expérience `homepage_recommended` en **running**, trafic **1 %** (admin, MFA).
2. Rien d'autre : pas de redéploiement, pas de code.

Réversible instantanément (repasser en Draft / 0 %, ou pause/rollback, ou couper le flag).

## 5. SEO

`null` = aucun DOM ajouté. Le `<SEO>` (Organization/Website JSON-LD) est **inchangé**. Le fetch
est client-only → les robots (prerender) ne voient aucun contenu supplémentaire. **Aucun impact
SEO.**
