# G2.0 — 13 · Tests & Vérification

## 1. Contexte : pas de test-runner dans le repo

Le projet frontend (`base44-app`) **n'a pas** de framework de test installé (ni vitest, ni
jest, ni @testing-library). Les scripts disponibles sont `lint`, `typecheck`, `build`,
`preview`. Introduire un test-runner = décision d'infra distincte (nouvelles devDependencies
+ config + risque build). **Choix G2.0** : ne PAS ajouter de framework de test (respect de
« zéro régression ») et s'appuyer sur les **portes qualité existantes** + vérification live.

## 2. Portes qualité passées

| Porte | Commande | Résultat |
|-------|----------|----------|
| Lint (fichiers Growth) | `eslint src/components/admin/growth …` | ✅ 0 erreur |
| Build production | `vite build` | ✅ 2654 modules, build OK |
| Déploiement | CodeBuild `VITE_APP_MODE=admin` → ECR → ECS | ✅ admin rev 134 |
| Bundle live | grep du JS déployé | ✅ contient « Growth Control Center » / « growth-overview » |

## 3. Vérification manuelle (checklist)

- **Navigation** : la section « Growth » apparaît dans la sidebar avec 12 sous-menus ;
  chaque clic route vers le bon panel (dispatch `GROWTH_PANELS`).
- **API** : chaque panel appelle uniquement des endpoints `/api/admin/growth/*` existants
  (aucun mock) ; erreurs → bandeau d'erreur ; vide → empty state.
- **Responsive** : grilles KPI en 2/3/5 colonnes (Tailwind `sm:`/`lg:`) ; tables en
  `overflow-x-auto`.
- **Dark mode** : classes `dark:` sur cartes/tables/textes (compatible thème `class`).
- **Permissions** : accès admin garanti par `Admin.jsx` (hôte + rôle) + guards backend
  (ADMIN/SUPER_ADMIN + MFA). Lecture seule ; boutons d'action désactivés.
- **Export** : CSV et Excel testés côté client (téléchargement).

## 4. Réserve

Une suite de tests composants (vitest + @testing-library) est recommandée dans un incrément
dédié — non incluse ici pour ne pas modifier l'outillage build existant.
