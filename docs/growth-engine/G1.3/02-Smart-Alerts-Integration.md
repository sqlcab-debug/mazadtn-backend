# G1.3 — 02 · Smart Alerts Integration (Shadow)

> **Objet** : Smart Alerts consomme le Recommendation Core **en shadow**. Les alertes
> continuent de fonctionner **exactement comme aujourd'hui** ; la reco n'est utilisée que
> pour **préparer le futur tri intelligent**.

## 1. Mécanisme (découplé)

1. À chaque match, `AlertMatchService` (G1.1) émet un **signal neutre**
   `growth.alert.matched` (`{ userId, lotId, saleId, matchId, ruleId, priority, eventType }`)
   — **fire-and-forget**, ne modifie NI l'alerte NI l'envoi (il n'y en a pas).
2. `AlertsShadowConsumerService` (`@OnEvent('growth.alert.matched')`) écoute. **Gate** :
   `growth.enabled` + `activation.enabled` + `alerts.enabled`. OFF → sortie immédiate.
3. Il appelle `reco.recommend(userId, lots)` (résultat en cache) et **cherche le lot alerté**
   dans les recommandations :
   - présent → décision `alert_enriched` (score + rang du lot) ;
   - absent → décision `alert_not_recommended` (score 0, rang null).
4. Écrit la décision dans `growth_recommendation_decisions` (context `smart_alert`).

## 2. Invariants

- **L'alerte réelle n'est jamais modifiée** : ni statut, ni contenu, ni programmation.
- **Aucune notification** n'est envoyée (les alertes G1.1 sont elles-mêmes shadow).
- L'émission est **non bloquante** : `emit()` n'attend pas le consommateur (async).
- Le consommateur **ne lève jamais** (try/catch) : une panne reco n'affecte pas les alertes.

## 3. Objectif : futur tri intelligent

La décision shadow mesure, pour chaque lot alerté, **s'il aurait aussi été recommandé** et à
quel rang. Accumulées, ces décisions permettront (sprint futur) de **trier** les alertes par
pertinence — sans jamais avoir modifié le comportement actuel.

## 4. Observabilité

- `AlertsShadowConsumerService.getStats()` → `{ received, enriched, notRecommended, skipped, errors }`.
- Dashboard : `GET /api/admin/growth/recommendations/activation/alerts-enriched` +
  `alertEnrichedRate` dans l'overview.

## 5. Modification G1.1 (additive)

Seul ajout à `AlertMatchService` : un paramètre constructeur `@Optional() EventEmitter2` et
un `emitGrowthChannel(...)` **après** l'écriture du match. Aucun changement de logique
d'alerte. Les tests G1.1 (23/23) restent verts.
