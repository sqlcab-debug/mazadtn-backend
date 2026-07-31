# G2.3 — 04 · Telemetry Validation (Phase 5)

**Source** : table `growth_placement_telemetry` (G2.2) · **Dashboard** : *Growth → Homepage Perso*
+ synthèse dans *Production Readiness*.

---

## 1. Objet

Vérifier que la **télémétrie** du placement homepage est **collectable et lisible** (structure,
endpoint, agrégats) — **sans données réelles**, puisque le canary est à 0 % et que le composant
public reste invisible.

## 2. Signaux couverts (schéma `growth_placement_telemetry`)

| Signal | Colonne | Disponible |
|--------|---------|------------|
| Impression | `event_type='impression'` | ✅ |
| Clic | `event_type='click'` | ✅ |
| Temps de visibilité | `dwell_ms` | ✅ |
| Position | `position` | ✅ |
| Latence visible | `latency_ms` | ✅ |
| Variante | `variant` | ✅ |
| Fallback | `event_type='fallback'` | ✅ |
| Sujet | `subject_key` | ✅ |

Agrégats dérivés (dashboard) : **CTR** = clics / impressions, **latence moyenne**, **dwell
moyen**, **fallback count**, **utilisateurs touchés**.

## 3. Validation de la chaîne

L'étape `telemetry` du pipeline (`01-Pipeline.md`) confirme que la table est **présente et
requêtable** (`COUNT(*)`). L'endpoint public d'ingestion `POST /api/growth/placements/telemetry`
(G2.2) reste **fire-and-forget** (`sendBeacon`) et **ignore** les événements tant que le placement
est disabled (`{recorded:false}`) → **aucune ligne parasite** en shadow.

## 4. État attendu à 0 %

- `growth_placement_telemetry` **vide** (aucune impression → le composant rend `null`).
- Les KPI du dashboard affichent donc `0` partout → **cohérent** avec « invisible ».
- Dès le passage `INTERNAL_ONLY` / `1 %`, les testeurs/premiers utilisateurs génèrent les
  premières lignes → CTR/latence/dwell/fallback deviennent exploitables **sans redéploiement**.

## 5. Sûreté

- Ingestion **non bloquante** (`sendBeacon`), **shadow=true** sur chaque ligne.
- **Aucune PII** : `subject_key` est dérivé (hash sujet), pas d'IP brute, pas d'email en clair.
- Endpoint admin de lecture `GET /api/admin/growth/placements/homepage` gardé **JWT + RBAC**.
