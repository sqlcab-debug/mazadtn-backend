# G2.1 — 00 · Audit

> **Objet** : cartographier ce qui existe avant de créer le Placement Engine.

## 1. Backend disponible (réutilisé)

| Brique | Sprint | Réutilisation |
|--------|--------|---------------|
| **Recommendation Core** (`RecommendationService`, exporté) | G1.2B | Contenu des placements (`recommend` / `recommendAnonymous`) |
| **FeatureDecision** (`FeatureDecisionService`, exporté) | G1.4A | Contrôle par flag/expérience (« is feature enabled for this user? ») |
| **Interest Graph** | G1.2A | Via la reco + segments (`growth_user_segments`) |
| **Governance/audit** | G0.3 | Audit des mutations |
| **Feature flags** | G0.2 | Nouveau flag `growth.placements.enabled` |

## 2. Frontend existant (à NE PAS modifier)

- **Homepage publique** (`Home.jsx`, www build) : sections ventes/lots/catégories/recherche.
- **Cartes** (LotCard / SaleCard) : composants d'affichage réutilisables.
- **Growth Control Center** (G2.0, admin build) : sidebar « Growth » + dispatch.

> Le Placement Engine **ne modifie pas** la Homepage publique. Les composants React sont
> **préparés mais non montés** (aucun changement visible).

## 3. Constat clé

Aujourd'hui, un écran qui voudrait afficher des recommandations appellerait directement le
Recommendation Core. **Objectif G2.1** : interdire cela — tout affichage passe par le
**Placement Engine**, seule couche autorisée à décider *où/quoi/combien*.

## 4. Décisions

1. **Module backend** `growth-placements` : 5 tables + moteur de résolution + API.
2. **Intégration** FeatureDecision (gate) + Recommendation Core (contenu) + fallback catalogue.
3. **BONUS** : variation par dimension (segment/langue/appareil/campagne/expérience/saison)
   via `growth_placement_rules`, sans toucher le frontend.
4. **Frontend** : composants publics (`usePlacement`, `GrowthPlacement`) **présents mais non
   montés** + page **Placement Engine** dans le Growth Control Center admin (preview shadow).
5. **Shadow / OFF** : tant que `growth.placements.enabled` OFF → `disabled=true` → aucun item
   → aucun changement visible.

**Conclusion** : ajout 100 % additif, gaté, sans risque pour le site public (frontend non
monté), sans modif métier.
