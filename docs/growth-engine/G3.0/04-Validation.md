# G3.0 — 04 · Validation multi-profils (Phase 4)

**Objet** : comparer le comportement du moteur selon le profil, et **prouver** que seul un compte
interne voit des recommandations.

---

## 1. Matrice de comportement (par construction + tests)

| Profil | `isInternalTester` | Décision FeatureDecision | Placement | Voit des recos ? |
|--------|--------------------|--------------------------|-----------|------------------|
| **Administrateur** (`admin`) | ✅ true | `treatment` (internal_tester) | reco → items / fallback | **OUI** |
| **Super admin** (`super_admin`) | ✅ true | `treatment` | reco → items | **OUI** |
| **Internal tester** (rôle/whitelist) | ✅ true | `treatment` | reco → items | **OUI** |
| **Vendeur** (`seller`) | ❌ false | `out_of_traffic` (0 %) | `disabled` | **NON** |
| **Acheteur** (`buyer`) | ❌ false | `out_of_traffic` | `disabled` | **NON** |
| **Anonyme** (pas de JWT) | ❌ false | `out_of_traffic` | `disabled` | **NON** |
| **Sans historique** (interne, cold start) | ✅ true | `treatment` | reco froide (popularité/récence) puis fallback | **OUI** (contenu générique) |
| **Avec historique** (interne) | ✅ true | `treatment` | reco personnalisée (Interest Graph) | **OUI** (contenu ciblé) |

## 2. Comparaison qualité / pertinence / temps / fallback

| Axe | Interne sans historique | Interne avec historique |
|-----|-------------------------|--------------------------|
| **Qualité** | items valides (lots actifs/à venir) | items valides + tri par affinité |
| **Pertinence** | popularité + récence + disponibilité | + scores d'intérêt (catégorie/vendeur/région/prix) |
| **Temps de calcul** | `computeMs` mesuré (Reco Core) | idem + chargement contexte d'intérêt |
| **Fallback** | catalogue si reco vide | catalogue si reco vide |

La reco est **reproductible** (scoring déterministe) et **explicable** (chaque item porte son
détail) — cf. Recommendation Core (G1.2B).

## 3. Preuve en direct (post-activation)

- **Anonyme** : `reason=feature_out_of_traffic`, `disabled=true`, `items=0` (vérifié en prod).
- **Interne** : chemin `internal_tester → treatment → reco` prouvé par les tests unitaires
  (`feature-decision.spec` : internal_tester + 0 % → `treatment/enabled`; `internal-tester.spec`
  : admin/super_admin → true, buyer/seller → false).

## 4. Comment un interne valide visuellement

1. Se connecter sur **www.mazadtn.com** avec un compte **admin / super_admin / internal_tester**
   (ou un compte dont l'email est dans `growth.internalTesters`).
2. Ouvrir la **page d'accueil** → le bloc « Recommandé pour vous » apparaît.
3. Ouvrir la même page en **navigation privée** (anonyme) → **aucun bloc**.
4. Suivre l'activité en temps réel dans *Growth → Operations* (impressions, clics, décisions).
