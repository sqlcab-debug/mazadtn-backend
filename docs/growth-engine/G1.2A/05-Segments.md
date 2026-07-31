# G1.2A — 05 · Segments (enrichissement SHADOW)

> **Objet** : alimenter les **segments existants** (G0.3 : `growth_segments` /
> `growth_user_segments`) à partir des profils d'intérêt. 100 % **SHADOW**.

## 1. Segments dérivés (préfixe `interest.*`, aucune collision)

| Segment | Clé | Règle |
|---------|-----|-------|
| Collectionneur | `interest.collector` | bids ≥ 40 **et** top catégorie ≥ 60 **et** écart avec la 2ᵉ ≥ 30 |
| Acheteur occasionnel | `interest.occasional_buyer` | au moins un `won`/`payments` (< seuil pro) |
| Acheteur professionnel | `interest.pro_buyer` | `payments` ou `won` ≥ 60 |
| Très actif | `interest.very_active` | niveau d'activité `high` |
| Faible activité | `interest.low_activity` | niveau `low` ou `dormant` |
| Budget élevé | `interest.high_budget` | bande `20k-100k` ou `100k+` |
| Budget faible | `interest.low_budget` | bande `0-1k` ou `1k-5k` |
| Spécialiste automobile | `interest.specialist_auto` | nom de la catégorie dominante ~ auto/véhicule |
| Spécialiste immobilier | `interest.specialist_realestate` | ~ immobilier/terrain/appartement |
| Spécialiste industrie | `interest.specialist_industry` | ~ industrie/machine/équipement |
| Spécialiste informatique | `interest.specialist_it` | ~ informatique/ordinateur/serveur |

`computeSegments()` est **pur** (testé unitairement). La correspondance « spécialiste »
utilise le **nom** de la catégorie dominante (lecture `categories`, best-effort).

## 2. Écriture (SHADOW)

Pour chaque recalcul de profil :
1. Supprime les `interest.*` de l'utilisateur dans `growth_user_segments`.
2. Réinsère les segments courants `(segment_key, user_id, run_id)`.
3. Upsert la **définition** dans `growth_segments` (`mode='shadow'`, `is_active=true`).
4. Reporte la liste dans `growth_interest_profiles.segments` (JSON).
5. Audit `growth_interest_audit` (`segments_enriched`).

## 3. Garanties

- **Aucune collision** avec les segments métier existants (préfixe dédié `interest.*`).
- **SHADOW** : `mode='shadow'` ; aucun segment n'active de communication.
- **Idempotent** : recomputé à chaque rafraîchissement, remplace les précédents.
- **Ne lève jamais** : tout en try/catch.

## 4. Consommation future

Les modules aval (CRM, Recommendations, Campaigns) liront ces segments **au lieu de**
recalculer les leurs — cohérence garantie par la source unique (Interest Graph).
