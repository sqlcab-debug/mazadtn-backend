# G1.2B — 07 · RGPD / Privacy

> **Objet** : recommandations respectueuses du RGPD, auditable, supprimable, sans donnée
> sensible dans les logs.

## 1. Données stockées

- **Uniquement des identifiants** (`user_id`, `lot_id`, `sale_id`), scores et explications
  (composants + points + détail textuel non personnel).
- **Aucune** donnée sensible : pas d'email, nom, téléphone, IP dans les tables ou les logs.
- Les logs applicatifs ne contiennent qu'un éventuel `user_id` + code d'erreur.

## 2. Consentement

Les recommandations dérivent de l'Interest Graph (profilage). Le Recommendation Core est
**shadow** : il calcule mais **n'affiche rien** et **n'envoie rien**. L'usage **aval**
(afficher/notifier) devra vérifier `profiling_opt_in` (G0.3) avant exploitation active.

## 3. Droit à l'effacement / anonymisation

```sql
DELETE FROM mazadtn.growth_recommendation_scores    WHERE user_id = $1;
DELETE FROM mazadtn.growth_recommendation_profiles  WHERE user_id = $1;
DELETE FROM mazadtn.growth_recommendation_history   WHERE user_id = $1;
DELETE FROM mazadtn.growth_recommendation_cache     WHERE user_id = $1;
DELETE FROM mazadtn.growth_recommendation_snapshots WHERE user_id = $1;
```
Les tables ne référencent que `user_id` (+ ids de lots publics) → dissocier/randomiser
`user_id` suffit à anonymiser. Aucune FK dure : purge sûre, sans effet de bord métier.

## 4. Audit

Chaque calcul / recalcul / replay → `growth_recommendation_audit` +
`growth_governance_audit`. Traçabilité append-only.

## 5. Minimisation

- Contexte catalogue lu **au moment du calcul** puis **non conservé** (seuls ids + score +
  explication sont stockés).
- Bornes strictes (`candidates.max`, `results.max`, `recalculate` ≤ 500).
- Cache TTL court → pas de rétention prolongée des résultats.

## 6. Contrôle

Entièrement gouverné par Feature Flags (`growth.recommendations.enabled`) + Kill Switch
Growth. OFF → aucune recommandation, aucune donnée produite.
