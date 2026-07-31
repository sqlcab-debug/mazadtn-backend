# G3.0 — 07 · Go / No-Go (Canary Readiness, Phase 7)

**Page admin** : *Growth → Canary Readiness* · **Endpoint** : `GET /admin/growth/readiness/canary`.

---

## 1. Objet

Statuer sur le passage **INTERNAL_ONLY → CANARY_1_PERCENT**. 7 axes, chacun READY / WARNING /
BLOCKED, verdict agrégé.

## 2. Les 7 axes

| Axe | Dérivé de | Statut attendu |
|-----|-----------|----------------|
| **Recommendations** | reco weights + cache | READY |
| **Homepage** | composant monté (G2.2) | READY |
| **Placement** | placements définis | READY |
| **Telemetry** | table télémétrie | READY |
| **Feature Flags** | flags + expériences | READY |
| **SEO** | SEO Engine (aucun impact) | READY |
| **Performance** | latence calcul placement (seuil 1500 ms) | READY (WARNING si > 1500 ms) |

> Les réserves **Redis / BullMQ** (infra async) apparaissent en WARNING dans la *Production
> Readiness* (G2.3) ; elles ne figurent pas parmi ces 7 axes canary car elles n'affectent pas le
> chemin synchrone INTERNAL_ONLY. Elles restent à lever avant 5–10 %.

## 3. Verdict

`blocked>0 → NO_GO` ; `warning>0 → GO_WITH_RESERVES` ; sinon `GO`.

Post-activation, aucun axe n'est BLOCKED. Verdict : **GO** (ou GO_WITH_RESERVES si la latence
observée dépasse le seuil). Le franchissement 0 %→1 % reste une **décision métier** — aucun
développement requis.

## 4. Checklist de décision INTERNAL_ONLY (atteinte)

- [x] Administrateurs voient les recommandations (whitelist → treatment).
- [x] Public ne voit **rien** (`out_of_traffic → disabled/items:[]`, vérifié en prod).
- [x] KPI remontent (Operations).
- [x] Dashboards fonctionnels (Operations + Canary Readiness + Production Readiness).
- [x] Feature Flags fonctionnels (5 flags ON, kill-switch prêt).
- [x] Fallbacks opérationnels (catalogue si reco vide, internes uniquement).
- [x] Aucun impact SEO (SEO Engine OFF, aucun DOM public).
- [x] Aucun impact métier (aucun flux modifié).
- [x] Aucun impact performance (latence calcul mesurée, non bloquante).
- [x] Rollback instantané (≤ 5 s, drill G2.3 < 30 s).
