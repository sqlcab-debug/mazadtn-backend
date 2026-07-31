# G1.2A — 08 · RGPD / Privacy

> **Objet** : profilage **respectueux du RGPD**, auditable, supprimable, sans donnée
> sensible dans les logs.

## 1. Données stockées

- **Uniquement des identifiants** (`user_id`, `category_id`, `seller_id`) + clés dérivées
  (ville/gouvernorat, bande de budget), scores numériques, dates.
- **Aucune** donnée sensible : pas d'email, nom, téléphone, IP en clair dans les profils.
- Les logs applicatifs ne contiennent **aucun** payload personnel (uniquement `user_id`
  éventuel + code d'erreur).

## 2. Consentement (profilage)

Le socle de consentement (G0.3 `growth_marketing_consents`) inclut `profiling_opt_in`. Le
Interest Graph est **shadow** : il calcule des profils **sans** envoyer ni cibler. L'usage
**aval** (recommandations, ciblage) devra vérifier `profiling_opt_in` avant toute
exploitation active — le calcul shadow prépare cette donnée, il ne l'exploite pas.

## 3. Droit à l'effacement / anonymisation

- **Suppression** : purge par utilisateur
  ```sql
  DELETE FROM mazadtn.growth_interest_profiles  WHERE user_id = $1;
  DELETE FROM mazadtn.growth_interest_scores    WHERE user_id = $1;
  DELETE FROM mazadtn.growth_interest_events    WHERE user_id = $1;
  DELETE FROM mazadtn.growth_interest_history   WHERE user_id = $1;
  DELETE FROM mazadtn.growth_interest_snapshots WHERE user_id = $1;
  DELETE FROM mazadtn.growth_user_segments      WHERE user_id = $1 AND segment_key LIKE 'interest.%';
  ```
- **Anonymisation** : les tables ne référencent que `user_id` — dissocier/randomiser cet id
  suffit à anonymiser le profil (aucune autre PII à masquer).
- Aucune FK dure : la purge est sûre et sans effet de bord métier.

## 4. Audit

Toute opération sensible (recalcul, enrichissement, sweep) → `growth_interest_audit` /
`growth_governance_audit`. Traçabilité complète, append-only.

## 5. Minimisation

- Contexte de lot lu **au moment du signal** puis **non conservé** (seuls les ids dérivés
  sont stockés).
- Bornes strictes (`recalculateAll` ≤ 500, sweep ≤ 5000) → pas de balayage massif non maîtrisé.
- Décroissance temporelle → les intérêts anciens s'effacent naturellement (droit à l'oubli
  « soft »).

## 6. Contrôle

Entièrement gouverné par Feature Flags (`growth.interests.enabled`) + Kill Switch Growth.
OFF → aucun profilage, aucune donnée produite.
