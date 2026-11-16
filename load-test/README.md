# Test de charge MazadTN — k6

Script : [`k6-mazadtn.js`](./k6-mazadtn.js). Montée en charge progressive avec **arrêt automatique** si la plateforme se dégrade (p95 > 2 s ou erreurs > 5 %).

## Installer k6
- Windows : `winget install k6` (ou https://k6.io/docs/get-started/installation/)
- Vérifier : `k6 version`

## Lancer

Depuis `mazadtn-backend/mazadtn-backend/` :

```bash
# 1) Baseline PROD-SAFE (lecture seule, doux) — ne sature pas, mesure la latence
k6 run load-test/k6-mazadtn.js

# 2) Montée plus haute
k6 run -e MAX_VUS=200 -e HOLD=3m load-test/k6-mazadtn.js

# 3) Test COMPLET en PRÉPROD (ajoute détail lot + login bcrypt)
k6 run -e BASE_URL=https://preprod.exemple/api \
       -e INCLUDE_LOT_DETAIL=true -e INCLUDE_LOGIN=true \
       -e TEST_EMAIL=loadtest@mazadtn.tn -e TEST_PASSWORD='***' \
       -e MAX_VUS=300 load-test/k6-mazadtn.js
```

## ⚠️ 3 règles de sécurité (à respecter avant tout run réel)

1. **Jamais pendant des enchères actives.** Vérifier `GET /api/lots/active` → si des lots sont en cours, reporter à un créneau calme (ou préprod).
2. **Défauts prod-safe.** Par défaut : 100 % lecture seule, PAS de détail de lot (écrit le compteur de vues), PAS de login (bcrypt + events + rate-limit). N'activer `INCLUDE_LOT_DETAIL` / `INCLUDE_LOGIN` **qu'en préprod**.
3. **Seuils d'arrêt actifs.** p95 > 2 s ou erreurs > 5 % ou 5xx > 1 % → k6 stoppe seul.

## ⚠️ Le rate-limiter fausse une charge mono-machine

Le backend limite **~120 req/min par IP** (`ProxyThrottlerGuard`, clé = `CF-Connecting-IP` / `X-Forwarded-For` / `req.ip`). Depuis **une seule machine**, toute la charge partage une IP → plafonnée à **~2 req/s**, puis **429**. Un `rate_throttled_429` élevé dans le résumé = tu mesures la limite, **pas** le backend.

Pour un **vrai test de saturation**, deux voies :

### Voie A — Charge distribuée (recommandé, aucune modif backend)
- **k6 Cloud** (`k6 cloud load-test/k6-mazadtn.js`) : exécuteurs multi-IP gérés par Grafana. Nécessite un compte k6 Cloud.
- Ou plusieurs runners (VMs/containers dans des sous-réseaux à IP publiques distinctes) lançant le même script.

### Voie B — Skip throttle temporaire pour l'IP/en-tête de test (sur préprod de préférence)
Passer un en-tête secret que le backend laisse passer **le temps du test** :
```bash
k6 run -e BYPASS_HEADER_NAME=x-loadtest-key -e BYPASS_HEADER_VALUE='<secret>' load-test/k6-mazadtn.js
```
Côté backend, ajouter **temporairement** un court-circuit dans le guard :
`src/common/guards/proxy-throttler.guard.ts` → dans `shouldSkip()` (ou `canActivate`), retourner `true` si
`req.headers['x-loadtest-key'] === process.env.LOADTEST_BYPASS_KEY` et que `LOADTEST_BYPASS_KEY` est défini.
**Retirer / vider `LOADTEST_BYPASS_KEY` immédiatement après le test.** Ne JAMAIS laisser ce bypass actif en prod.

## Lire les résultats
- Résumé lisible en fin de run (débit, p50/p95/p99, % 429, % 5xx, latence par endpoint).
- JSON complet : `load-test/last-run-summary.json`.

**Ce qu'on cherche** : le palier de VUs (donc de req/s) à partir duquel le **p95 décroche** (>1–2 s) ou les **5xx** apparaissent = plafond du backend actuel (1 tâche 0,5 vCPU). On compare ensuite avec le backend en Phase 2 (Redis + 2 tâches) pour chiffrer le gain.

## Objectif de mesure
- **Baseline connue** (2026-08-16, prod, hors charge) : `/lots/active` p50 ~220 ms end-to-end (~35 ms serveur), `/health` ~120 ms. Backend CPU organique faible ; RDS < 8 %.
- **Inconnu à chiffrer** : le pic de concurrence (clôture d'enchère très suivie) sur 1 tâche 0,5 vCPU — c'est ce que ce test doit révéler.
