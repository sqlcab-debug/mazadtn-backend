# G2.1 — 06 · Frontend (préparé, non monté)

> **Objet** : composants React **présents et prêts**, mais qui **ne s'affichent jamais** tant
> que les flags sont OFF. **Non montés** sur la Homepage publique en G2.1 → zéro changement
> visible, zéro risque sur le site public.

## 1. Composants ajoutés (www codebase)

| Fichier | Rôle |
|---------|------|
| `src/components/growth/placementApi.js` | Client public `/api/growth/placements/*` (bearer optionnel) |
| `src/components/growth/usePlacement.js` | Hook : `{ disabled, items, source, decision, loading }` |
| `src/components/growth/GrowthPlacement.jsx` | Composant : rend `null` si `disabled`, sinon les items |

## 2. Comportement

- `GrowthPlacement` appelle le Placement Engine et **rend `null`** tant que `disabled` ou
  `loading` ou `items` vide → **aucun flash, aucun décalage de layout**.
- Ne connaît pas le Recommendation Core : passe par le Placement Engine.
- `renderItem` permet de brancher la vraie carte (`LotCard`/`SaleCard`) lors du montage.

## 3. Non monté (garantie zéro changement visible)

En G2.1, ces composants **ne sont pas insérés** dans `Home.jsx` (ni les autres pages
publiques). Ils existent dans le code, prêts. Le site public **n'est pas redéployé**.

## 4. Montage futur (rollout, une ligne)

Quand le rollout sera décidé (flag `growth.placements.enabled` + feature ON) :
```jsx
import GrowthPlacement from "@/components/growth/GrowthPlacement";
// dans Home.jsx, à l'emplacement voulu :
<GrowthPlacement placementKey="homepage.recommended" title="Recommandé pour vous"
  renderItem={(it) => <LotCard lotId={it.id} />} />
```
Puis redéployer le www. Tant que les flags restent OFF, le composant reste invisible
(`null`) → activation **progressive et réversible** par flag.

## 5. Admin

La page **Placement Engine** (Growth Control Center) est déployée sur l'admin et fournit un
**aperçu shadow** end-to-end sans toucher le site public.
