# G3.0 — 02 · Growth Operations (Phase 3)

**Page admin** : *Growth → Operations* (`growth-operations`).
**Service** : `OperationsService` · **Endpoints** : `/admin/growth/readiness/operations[/kpi|/timeline|/recent]`.

---

## 1. Objet

Observer le moteur **en conditions réelles** pendant la phase INTERNAL_ONLY : mode courant, flags
d'activation, KPI, timeline d'événements et dernières décisions. **Lecture seule.** En
INTERNAL_ONLY, seuls les internes produisent des décisions `shown`/`fallback`, donc les KPI
reflètent **exclusivement l'activité interne**.

## 2. Mode courant

Dérivé de `CanaryPolicyService.current('homepage_recommended')` :

| Champ | Valeur (post-activation) |
|-------|--------------------------|
| Mode | **INTERNAL_ONLY** |
| Public exposé | **NON** |
| Flags | growth/placements/recommendations/interests/experiments = ON |

Badges d'en-tête : `MODE · INTERNAL_ONLY` + `PUBLIC MASQUÉ` (vert).

## 3. Contenu de la page

1. **Flags d'activation** : les 5 bascules ON/OFF (rappel : rollback ≤ 5 s).
2. **KPIs** (12 cartes) : Internes actifs · Impressions · CTR · Conversion · Latence · Fallback ·
   Reco calculées · Segments · Compute reco · Affichés · Erreurs (boot) · Couverture reco.
3. **Timeline** : événements fusionnés (placement / télémétrie / reco), triés par date.
4. **Popularité** : items les plus impressionnés / cliqués.
5. **Dernières décisions FeatureDecision** : sujet · variante · trafic · bucket.
6. **Dernières impressions / fallbacks**.

## 4. Endpoints

| Endpoint | Renvoie |
|----------|---------|
| `GET …/operations` | `{ mode, publicExposed, policy, flags, kpis }` |
| `GET …/operations/kpi?days=` | `{ kpis, popularity }` |
| `GET …/operations/timeline?limit=` | événements fusionnés |
| `GET …/operations/recent?limit=` | `{ recommendations, impressions, clicks, fallbacks, decisions }` |

Tous gardés **JWT + RBAC (ADMIN/SUPER_ADMIN)**. Chaque requête SQL est défensive
(try/catch → valeur neutre) : le service **ne lève jamais**.

## 5. Lecture attendue juste après activation

Tant qu'aucun interne n'a encore navigué sur la homepage, les KPI sont proches de **0** (aucune
impression) — **normal**. Dès qu'un admin/tester connecté ouvre www.mazadtn.com, les premières
impressions/décisions/reco apparaissent, **sans redéploiement**.
