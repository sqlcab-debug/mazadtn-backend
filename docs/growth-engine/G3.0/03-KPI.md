# G3.0 — 03 · KPI (Phase 5)

**Service** : `OperationsService.kpis(days)` + `.popularity(days)`.
**Fenêtre** : glissante (défaut 7 j, bornée 1–90).

---

## 1. KPI calculés automatiquement

| KPI | Formule / source |
|-----|------------------|
| **Internes actifs** | `COUNT(DISTINCT subject_key)` où `decision<>'disabled'` (placement_history) |
| **Impressions** | télémétrie `event_type='impression'` |
| **Clics** | télémétrie `event_type='click'` |
| **CTR** | clics / impressions |
| **Conversion** (proxy) | utilisateurs ayant cliqué / utilisateurs ayant vu (niveau user) |
| **Temps moyen** | `AVG(dwell_ms)` (temps de visibilité) |
| **Latence** | `AVG(latency_ms)` télémétrie, sinon `AVG(compute_ms)` placement |
| **Fallback** | `decision='fallback'` (placement_history) |
| **Affichés (shown)** | `decision='shown'` |
| **Couverture reco** | shown / (shown + fallback) — part servie par une vraie reco |
| **Reco calculées** | `COUNT(*)` recommendation_history + moyenne des `result_count` |
| **Compute reco** | `AVG(compute_ms)` recommendation_history |
| **Segments** | `COUNT(DISTINCT segment_key)` `interest.%` |
| **Popularité** | items groupés par `item_id`, triés par impressions/clics |
| **Erreurs** | compteur mémoire du Placement Engine (depuis le boot) |

## 2. Robustesse

- **Aucune division par zéro** : CTR/conversion/couverture = 0 si dénominateur nul.
- **Requêtes défensives** : chaque agrégat retombe sur `{}` en cas d'erreur → 0.
- **`FILTER (WHERE …)`** PostgreSQL : impressions/clics/fallback comptés en une passe.

## 3. Interprétation en INTERNAL_ONLY

Seuls les internes génèrent de l'activité → **les KPI mesurent la qualité perçue par les
testeurs internes**, pas un trafic public. C'est exactement l'objectif : valider *qualité,
pertinence, temps de calcul, fallback* avant d'ouvrir au public (canary 1 %).

## 4. Tests

`operations.spec.ts` vérifie : CTR=0.1 (10/100), conversion=8/50, couverture=80/100,
internes=5, dwell/latence/segments, et le cas « aucune donnée → 0 partout, aucune division par
zéro ». Voir `05-Tests.md`.
