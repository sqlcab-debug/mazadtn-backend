# G2.3 — 05 · Dashboard « Production Readiness » (Phase 6)

**Panel admin** : `src/components/admin/growth/GrowthReadinessPanel.jsx`
**Onglet** : *Growth → Production Readiness* (`growth-readiness`, 15ᵉ page Growth).

---

## 1. Objet

Une page d'administration **lecture seule** (sauf le drill, isolé) qui rend l'état de préparation
**visible d'un coup d'œil** : chaque brique en **READY / WARNING / BLOCKED**, le verdict global, la
santé du pipeline, la politique canary, la checklist Go/No-Go et le rollback drill.

## 2. Sources (aucun mock)

| Bloc | Endpoint |
|------|----------|
| Verdict + matrice + policy | `GET /api/admin/growth/readiness` |
| Pipeline (8 étapes) | `GET /api/admin/growth/readiness/pipeline` |
| Checklist Go/No-Go | `GET /api/admin/growth/readiness/checklist` |
| Rollback drill (bouton) | `POST /api/admin/growth/readiness/rollback-drill` (MFA) |

Chargement via `useGrowthMulti` (kit G2.0). RBAC/MFA imposés côté backend.

## 3. Contenu

1. **En-tête** : titre + badge de **verdict** (GO / GO AVEC RÉSERVES / NO GO) coloré.
2. **6 KPIs** : Éléments · READY · WARNING · BLOCKED · Pipeline (OK/KO + ms) · Canary (mode +
   « public masqué/exposé »).
3. **Matrice de readiness** : chaque brique avec pastille de statut + note explicative.
4. **Politique canary** : feature, mode, public exposé, expérience, rollout, nb testeurs.
5. **Validation du pipeline** : tableau Étape · Statut · Latence · Détail.
6. **Checklist Go/No-Go** : chaque case cochée/décochée + statut.
7. **Rollback Drill** : bouton (2 cycles) + résultats chronométrés (activation/rollback max,
   < 30 s, tous rollback OK).

## 4. Statuts visuels

- **READY** → vert (`CheckCircle2`)
- **WARNING** → ambre (`AlertTriangle`) — non bloquant
- **BLOCKED** → rouge (`XCircle`) — bloquant

Dark/light géré (classes `dark:` alignées sur le kit admin). Aucune couleur en dur hors palette.

## 5. Sûreté du panel

- **Lecture seule** hors drill ; le drill opère sur une expérience **isolée** (aucun impact).
- Erreur `428` (MFA) sur le drill → message explicite « réauthentifiez-vous », pas de crash.
- Aucun appel externe ; toutes les données viennent des endpoints internes gardés.
