# G2.3 — 02 · Test Accounts / Whitelist (Phase 2)

**Cœur du sprint** : permettre à des **testeurs internes explicitement autorisés** de voir les
recommandations **même à 0 % de rollout**, sans qu'**aucun autre utilisateur** ne les voie.

---

## 1. Deux mécanismes d'autorisation (OR)

Un sujet est un testeur interne si **l'un** des deux est vrai :

1. **Rôle** : son JWT porte `role = internal_tester` (comparaison insensible à la casse).
2. **Whitelist** : son `userId` **ou** son `email` figure dans le réglage runtime
   `growth.internalTesters` (liste CSV, insensible à la casse).

```ts
// GrowthConfigService
async isInternalTester(ctx: { userId?; email?; role? }): Promise<boolean> {
  if (String(ctx.role).toLowerCase() === 'internal_tester') return true;
  const list = await this.internalTesters();       // CSV → string[], cache 5 s
  const uid = String(ctx.userId).toLowerCase();
  const email = String(ctx.email).toLowerCase();
  return (!!uid && list.includes(uid)) || (!!email && list.includes(email));
}
```

Le réglage `growth.internalTesters` est stocké dans `app_settings` (comme tous les flags Growth),
avec un cache de 5 s (`internalTesters()`), et **vide par défaut** → whitelist inactive.

## 2. Bypass dans FeatureDecision

Dans `FeatureDecisionService.decide()`, **après** avoir trouvé l'expérience `running` et calculé
`subjectKey`, **avant** le split de trafic :

```ts
// 2bis) WHITELIST (G2.3) — testeur interne → variante « treatment » même à rollout 0 %.
if (await this.config.isInternalTester(ctx)) {
  const variants = await this.ds.query('SELECT key, weight, is_control FROM ... WHERE experiment_id=$1', [exp.id]);
  const treatment = variants.find(v => !v.is_control && v.key !== CONTROL_VARIANT);
  return { feature, enabled: true, variant: treatment?.key || 'treatment',
           experimentKey: exp.key, reason: 'internal_tester', shadow: true };
}
```

**Un seul point d'injection.** Tous les consommateurs (Placement Engine → Homepage) passent par
`decide()`, donc la whitelist s'applique partout de façon cohérente, sans code dupliqué.

## 3. Pourquoi aucun autre utilisateur n'est concerné

- Le bypass est **strictement gardé** par `isInternalTester(ctx)` → un utilisateur public
  (pas de rôle testeur, pas dans la liste) **ne rentre jamais** dans cette branche.
- Il tombe alors dans le flux normal : audience → **split de trafic**. À **0 %**, `inTraffic`
  est faux → `reason=out_of_traffic`, `enabled=false`, `variant=control` → **rien affiché**.
- Preuve par test unitaire (`feature-decision.spec.ts`) :
  - testeur + rollout 0 % → `reason=internal_tester`, `enabled=true`, `variant=treatment` ✅
  - **non**-testeur + rollout 0 % → `reason=out_of_traffic`, `enabled=false` ✅

## 4. Propagation du contexte (email/role)

Pour que la whitelist par email/rôle fonctionne, le contexte sujet transporte désormais
`email` et `role` :

- `SubjectContext` (constants) : ajout de `email?: string|null` et `role?: string|null`.
- `placements-user.controller.ts` : `ctx()` extrait `email`/`role` du JWT (`req.user`) et les
  inclut dans le `SubjectContext` transmis au Placement Engine.

## 5. Comment autoriser un testeur (opérationnel)

1. **Par rôle** : émettre un compte avec `role = internal_tester` (aucune modif de données).
2. **Par liste** : renseigner `growth.internalTesters` (menu *Growth → Settings* / `app_settings`)
   avec les `userId` ou emails séparés par des virgules — effet en ≤ 5 s (cache).

> Tant que `growth.internalTesters` est **vide** et qu'aucun compte n'a le rôle `internal_tester`,
> la whitelist est **totalement inactive** — état par défaut en production.
