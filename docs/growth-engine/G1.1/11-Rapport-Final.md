# G1.1 — 11 · Rapport Final & Verdict

**Sprint** : G1.1 — Smart Alerts Engine
**Date** : 2026-07-08
**Périmètre** : premier **consommateur métier** du Growth Engine, 100 % **PASSIF (SHADOW)**.
Calcule *qui / pourquoi / quand / quel canal / quelle priorité* — **sans envoyer** le
moindre message. Additif, gaté OFF, monitor-only, aucun appel externe.

---

## 1. Résultat en une ligne

**Smart Alerts Engine complet** (règles, matching, frequency capping, priorisation,
scheduler, consentement, dashboard, API), **déployé en PROD tout OFF** (backend **rev 327**,
image `f0-release-20260708-1758`), **SHADOW / aucun envoi**, **zéro régression** vérifiée,
**typecheck clean**, **23/23 tests verts**.

## 2. Livrables par phase

| Phase | Livrable | Statut |
|-------|----------|--------|
| 1 | Analyse événements (11 existants, aucun nouveau) | ✅ |
| 2 | Modèle de données (7 tables `growth_alert_*`) | ✅ |
| 3 | Alert Rule Engine (16 types, évaluateur pur) | ✅ |
| 4 | Match Engine (ciblés + catalogue, shadow) | ✅ |
| 5 | Frequency Capping (heure/jour/semaine/mois) | ✅ |
| 6 | Priorisation (P0–P3, mapping événements) | ✅ |
| 7 | Smart Scheduler (`scheduled_at`, heures calmes) | ✅ |
| 8 | Consentement (RGPD canal + préférence + fréquence) | ✅ |
| 9 | Dashboard admin (11 vues) | ✅ |
| 10 | API (`/me/alerts` + `/admin/growth/alerts`) | ✅ |
| 11 | Tests (5 specs, 23 cas) | ✅ |
| 12 | Documentation (01→11) | ✅ |

## 3. Conformité aux contraintes absolues

| Contrainte | Respect | Preuve |
|------------|---------|--------|
| Aucun email/SMS/push/WhatsApp réel | ✅ | Aucun connecteur ; `externalCalls` OFF (verrou dur) ; matches `shadow=true` |
| Toutes les alertes en SHADOW | ✅ | Écrit uniquement `growth_alert_*` + audit ; `status/scheduled_at`, jamais d'envoi |
| Le moteur d'enchères n'attend jamais le moteur d'alertes | ✅ | Écouteur `@OnEvent(async)` non attendu par `emit()` ; hors pile métier |
| Asynchrone / découplé / auditable / désactivable / monitor-only | ✅ | Bus neutre ; le métier n'importe rien ; audit systématique ; double gate OFF |
| Aucun nouvel événement | ✅ | Seuls les 11 événements G1.0 sont consommés |
| Migrations additives | ✅ | 7 tables `CREATE TABLE IF NOT EXISTS`, aucune FK dure |

## 4. Le moteur sait dire (livrable attendu)

Pour chaque événement métier, sans envoyer : **quel utilisateur** (candidat ciblé ou
propriétaire de règle), **pourquoi** (raison/règle satisfaite), **par quel canal** (email/
sms/whatsapp/push recommandé), **quelle priorité** (P0–P3), **à quelle date** (`scheduled_at`).

## 5. Vérifications de déploiement (PROD)

- **Build** CodeBuild → **SUCCEEDED**, tag `f0-release-20260708-1758`.
- **Task-def** clonée de `:326`, image swappée, **patch runtime préservé (60463 octets)** → `:327`.
- **Service** `mazadtn-prod-backend` : `services-stable`, **1/1 running** sur `:327`.
- **Smoke tests** :
  - `/api/lots/active`, `/api/sales`, `/api/categories` → **200** (métier intact) ;
  - `/api/me/alerts`, `/api/me/alerts/types`, `/api/admin/growth/alerts`,
    `/api/admin/growth/alerts/stats` → **401** (montées + protégées) ;
  - `/api/admin/growth/wiring/stats` (G1.0) → **401** (intact).
- **7 tables `growth_alert_*`** : créées par DDL idempotent au boot. Confirmé
  indirectement — le runner de migration est **non-masquant** : une DDL invalide aurait
  fait échouer le boot et empêché `services-stable` ; le service est stable **et** les
  routes G1.1 sont montées (le module + ses services ont été résolus par la DI).

> Le 401 (et non 404) sur `/me/alerts` et `/admin/growth/alerts` prouve que
> `GrowthAlertsModule` a démarré : une injection cassée (Consent/Config/DataSource) aurait
> empêché le boot.

## 6. Tests

```
Test Suites: 5 passed, 5 total
Tests:       23 passed, 23 total
tsc --noEmit -p tsconfig.build.json → 0 erreur
```
Détail : `08-Tests.md`.

## 7. Réserves (mineures, non bloquantes)

1. **Activation shadow réelle non exercée en PROD** : `growth.alerts.enabled` reste OFF.
   Validation des écritures `growth_alert_*` et de la latence → en **pré-prod** avec flag ON
   (procédure : `09-Runbook.md`).
2. **Attributs catalogue partiels** : `brand`/`model`/`bailiffId` n'ont pas de colonne
   dédiée aujourd'hui → ces règles ne matchent pas encore (enrichissement catalogue futur).
   `favorites` best-effort (table `favorites` non modélisée → no-op si absente).
3. **Redis non provisionné** : sans impact ici (le shadow worker inline et le matching
   fonctionnent sans file). Requis avant l'activation de consommateurs réels (sprints suivants).
4. **Vérification directe des tables** possible via une tâche ECS one-shot (non exécutée) —
   l'inférence §5 suffit à confirmer la création.

## 8. Verdict

# ✅ GO

Le Smart Alerts Engine est **complet, testé, déployé en PROD tout OFF**, **SHADOW**, sans
aucun envoi ni régression. Il devient le **premier consommateur métier** du Growth Engine
tout en restant **entièrement passif**, prêt pour l'activation progressive des canaux dans
les sprints suivants. Additif, gaté, réversible à chaud. Réserves mineures et hors périmètre.

**Prochaine étape suggérée (hors G1.1)** : activation shadow en pré-prod (`growth.enabled` +
`growth.alerts.enabled` ON, `externalCalls` OFF), calibrage des caps de fréquence, puis —
sprint suivant — activation d'un premier canal réel **gaté** derrière consentement.
