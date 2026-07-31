# G2.0 — 01 · Architecture (Growth Control Center)

> **Objet** : module frontend admin Enterprise pour piloter tout le Growth Engine. Moderne,
> rapide, responsive, cohérent avec le design existant, **lecture seule**, dark/light.

## 1. Intégration (100 % additive)

```
AdminSidebar (SECTIONS)  ──section "Growth" (12 items)──►  currentTab = "growth-*"
        │
Admin.jsx (currentTab)  ──►  AdminContentPanel  ──GROWTH_PANELS[tab]──►  <GrowthXPanel/>
                                                                              │
                                          _kit.jsx (KpiCard/DataTable/…) + adminApi.get('/admin/growth/*')
```

- **Aucune** modification des pages métier, du routing global, des gardes d'auth.
- Le contenu Growth vit uniquement sous les onglets `growth-*`.

## 2. Fichiers ajoutés

| Fichier | Rôle |
|---------|------|
| `src/components/admin/growth/_kit.jsx` | Kit partagé (hooks + composants + export) |
| `src/components/admin/growth/GrowthOverviewPanel.jsx` | Executive dashboard (KPI) |
| `…/GrowthWiringPanel.jsx` | Event Wiring |
| `…/GrowthInterestsPanel.jsx` | Interest Graph |
| `…/GrowthRecommendationsPanel.jsx` | Recommendation Engine |
| `…/GrowthAlertsPanel.jsx` | Smart Alerts |
| `…/GrowthSeoPanel.jsx` | SEO Intelligence |
| `…/GrowthExperimentsPanel.jsx` | Experiments |
| `…/GrowthFeatureFlagsPanel.jsx` | Feature Management |
| `…/GrowthKpiPanel.jsx` | KPI |
| `…/GrowthMonitoringPanel.jsx` | Monitoring |
| `…/GrowthAuditPanel.jsx` | Audit |
| `…/GrowthSettingsPanel.jsx` | Settings (poids, lecture seule) |

Fichiers modifiés (additif) : `AdminSidebar.jsx` (section Growth), `AdminContentPanel.jsx`
(dispatch `GROWTH_PANELS`).

## 3. Kit partagé (`_kit.jsx`)

- `useGrowthData(path)` / `useGrowthMulti({k:path})` : chargement via `adminApi.get`
  (loading/error/reload). **Aucun accès base, aucune logique métier.**
- `KpiCard`, `PanelHeader`, `Card`, `Stat`, `ShadowBadge`, `StateBlock`.
- `DataTable` : recherche + tri + pagination + **export CSV/Excel** + états
  (loading skeleton / empty / error).
- `exportCsv`, `exportXls` : téléchargement client (aucune dépendance ajoutée).

## 4. Cohérence UX (AWS Console / Grafana-like)

- Grilles de KPI cards, tables denses, badges d'état, en-têtes clairs, états vides/erreur
  élégants, dark/light. Palette et arrondis alignés sur l'admin existant (`slate`,
  `rounded-2xl`, lucide).

## 5. Données : 100 % backend

Toutes les valeurs proviennent des endpoints `/api/admin/growth/*` construits en
G0.2 → G1.4A. **Aucun mock, aucune donnée simulée.** Comme tout est OFF/shadow en prod, les
pages affichent des **états vides honnêtes** (« Aucune donnée — moteur OFF ») plutôt que du
faux contenu.

## 6. Sécurité

- Accès admin déjà garanti par `Admin.jsx` (hôte + rôle) et les guards backend
  (ADMIN/SUPER_ADMIN + MFA). Le Control Center est **lecture seule** ; les rares boutons
  d'action sont **désactivés** (les mutations passent par le backend gardé).

## 7. Contraintes respectées

Aucun changement métier · aucune régression · aucun appel base direct · aucune recréation de
logique · uniquement présentation des données backend · lecture seule · responsive ·
dark/light.
