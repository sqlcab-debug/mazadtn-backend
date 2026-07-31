# G1.1 — 06 · Dashboard admin

> **Objet** : observabilité en **lecture seule**, jamais de PII (identifiants uniquement).
> Toutes les métriques dérivent des tables `growth_alert_*`.

## 1. Vues (`AlertsDashboardService`)

| Méthode | Contenu |
|---------|---------|
| `overview()` | total / matched / bloqués (consent, fréquence, préférences) / users / shadow |
| `byPriority()` | répartition P0–P3 |
| `byChannel()` | répartition par canal |
| `recentMatches(limit)` | derniers matches (ids, statut, `scheduled_at`) |
| `blocked(limit)` | alertes **rejetées** (statut `BLOCKED_*` + raison) |
| `consents()` | opt-in par canal (email/sms/whatsapp/push) |
| `frequencies(limit)` | utilisateurs les plus sollicités (fenêtre jour) |
| `topCategories(limit)` | catégories les plus ciblées par les règles actives |
| `topSearches(limit)` | mots-clés (recherches) les plus fréquents des règles |
| `rulesByType()` | compteurs de règles par type (total / actives) |
| `full()` | vue agrégée en un appel |

## 2. Correspondance avec la Phase 9

| Demandé | Fourni |
|---------|--------|
| Alertes calculées | `overview.total` / `overview.matched` |
| Alertes bloquées | `overview.blocked*` + `blocked()` |
| Consentements | `consents()` |
| Fréquences | `frequencies()` |
| Priorités | `byPriority()` |
| Matches | `recentMatches()` |
| Top catégories | `topCategories()` |
| Top recherches | `topSearches()` |
| Alertes rejetées | `blocked()` |

## 3. Accès

Routes `GET /api/admin/growth/alerts*` — `JwtAuthGuard + RolesGuard` (ADMIN/SUPER_ADMIN).
Lecture seule ; la seule mutation (`POST .../recalculate`) est protégée par MFA + audit.

## 4. Sécurité des données

Aucune requête ne renvoie de PII : seulement des `user_id`/`rule_id`, des compteurs et des
libellés de statut. Les libellés de raison de blocage sont des codes (`no_consent_push`,
`frequency:hour`), pas des données personnelles.
