# G1.4 — 10 · Runbook opérationnel

> État par défaut : **OFF** (aucune préparation SEO, aucune publication).

## 1. État nominal (PROD)

- Image backend `f0-release-20260709-1037` (task-def `mazadtn-prod-backend:331`).
- `growth.enabled = OFF`, `growth.seoEngine.enabled = OFF`.
- 8 tables `growth_seo_*` créées au boot, poids **seedés**, vides.
- `recalculate`/`replay` renvoient `{ disabled:true }`. Le sitemap live est **intact**.

## 2. Activation shadow (pré-prod d'abord)

> Le SEO Engine **ne publie rien** même activé (pages `published=false`).

1. `growth.enabled = true` + `growth.seoEngine.enabled = true`.
2. `POST /api/admin/growth/seo/recalculate` (MFA) → prépare pages + sitemaps.
3. `GET /api/admin/growth/seo` → overview (pages, publishables, avg score).
4. `GET /api/admin/growth/seo/health` → problèmes qualité.
5. `GET /api/admin/growth/seo/top` / `/pages` / `/jsonld` / `/sitemaps` → inspection.
6. `POST /api/admin/growth/seo/replay` (MFA) → `reproducible: true`.
7. Latence métier : **aucun** impact (calcul hors chemin métier, à la demande).

## 3. Commandes utiles

```bash
aws logs tail /ecs/mazadtn-prod-backend --region eu-west-3 --since 15m --filter-pattern "Seo"
curl -s https://api.mazadtn.com/api/admin/growth/seo -H "Authorization: Bearer <admin>"
```

## 4. Configuration des poids (sans redéploiement)

```sql
UPDATE mazadtn.growth_seo_weights SET weight = 25 WHERE key = 'weight.interest';
UPDATE mazadtn.growth_seo_weights SET weight = 40 WHERE key = 'param.freshness.tauDays';
```
Effet en ≤ 5 s (cache). `POST .../recalculate` pour réappliquer.

## 5. Diagnostic

| Symptôme | Cause probable | Action |
|----------|----------------|--------|
| `pages = 0` (SEO ON) | catalogue vide / aucun lot actif | vérifier `lots` actifs |
| Beaucoup de `incomplete` | descriptions courtes / JSON-LD invalide | voir `health` → issues |
| Scores bas | peu d'intérêt / popularité | attendre données G1.2A / trafic |
| `duplicates` > 0 | slugs/canonical en collision | vérifier noms de catégories |
| `redirectLoops` > 0 | règles `growth_seo_redirects` cycliques | corriger les redirects |

## 6. Incident → coupure immédiate

1. `growth.seoEngine.enabled = false` → moteur inerte (≤ 5 s), ou
2. `growth.enabled = false` (coupe tout le Growth), ou
3. Rollback image N-1 (cf. `11-Rollback.md`).

Le sitemap live et le métier ne sont jamais affectés.

## 7. Publication future (hors G1.4)

Servir les pages `ready` : nouveau contrôleur public + bascule `published=true` + intégration
au sitemap réel. Le moteur et les tables restent inchangés (`published` déjà prévu).
