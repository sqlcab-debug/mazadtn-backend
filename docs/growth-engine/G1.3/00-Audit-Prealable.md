# G1.3 — 00 · Audit préalable

> **Objet** : relire G1.1 / G1.2A / G1.2B et cartographier les points d'ancrage AVANT de
> brancher les consommateurs. Confirme le non-couplage et la réutilisation.

## 1. Briques existantes réutilisées

| Brique | Sprint | Réutilisation en G1.3 |
|--------|--------|------------------------|
| **Recommendation Core** (`RecommendationService`) | G1.2B | `recommend(userId, scope)` (cache) + nouveau `recommendAnonymous(scope)` |
| **Interest Graph** (`growth_interest_scores`, `..._profiles`) | G1.2A | Détection « a un profil » (personnalisé vs fallback) + `top_category_alignment` |
| **Smart Alerts** (`AlertMatchService`) | G1.1 | Émet un signal neutre `growth.alert.matched` à chaque match (additif) |
| **Segments** (`growth_user_segments interest.*`) | G1.2A | Consommés indirectement par le scorer reco |
| **Governance / audit** (`GrowthGovernanceService`) | G0.3 | Audit des mutations d'activation |
| **Feature flags** (`GrowthConfigService`) | G0.2 | 5 nouveaux flags d'activation |

## 2. API Recommendation Core existantes (G1.2B)

- User : `GET /api/me/recommendations[/lots|/sales]`.
- Admin : `GET /api/admin/growth/recommendations[/stats|/top|/heatmap|/explanations|/compute-time|/cache|/weights|/user/:id]`,
  `POST .../recalculate`, `POST .../replay`.
- Scorer enfichable via token `RECOMMENDATION_SCORER` (extensibilité ML).

## 3. Feature flags existants (avant G1.3)

`growth.enabled`, `growth.monitorOnly`, `growth.interests.enabled`,
`growth.recommendations.enabled`, `growth.externalCalls.enabled` (+ capacités). **Tous OFF**.

## 4. Points de NON-couplage (garantis)

- Le métier (Bids/Sales/Payments/Legal) **n'importe rien** du Growth.
- Smart Alerts **n'importe rien** de la reco : il **émet** un signal neutre sur le bus
  in-process ; le consommateur d'activation **écoute**. Découplage total préservé.
- Le Recommendation Core reste **query-driven** ; l'activation ne modifie pas son API.
- Aucun frontend public modifié : les endpoints d'activation sont **shadow** et **non
  imposés**.

## 5. Décisions d'architecture G1.3

1. **Nouveau module** `growth-recommendations-activation` (ne modifie pas les modules
   consommés, sauf 2 ajouts additifs : émission neutre dans Smart Alerts + export +
   `recommendAnonymous` dans la reco).
2. **5 flags** d'activation, tout OFF (sauf `shadowOnly=true` = sécurité).
3. **5 tables** de journalisation (expositions/décisions/feedback/audit/qualité).
4. **Consommateurs** : Smart Alerts (via événement neutre) + Homepage (service backend +
   API shadow). Fallback explicable. Feedback squelette. Dashboard + métriques qualité.

## 6. Risques identifiés & mitigations

| Risque | Mitigation |
|--------|-----------|
| Couplage alerts→reco | Signal neutre `growth.alert.matched` (aucun import) |
| Impact perf sur les alertes | Émission fire-and-forget non attendue ; consommateur gaté |
| Exposition réelle prématurée | `shadowOnly=true` + tous flags OFF + aucun affichage frontend |
| Fuite PII | Tables sans PII brute (ids + scores + explications) ; feedback sanitizé |
| Régression | 100 % additif ; tests + smoke de non-régression |

**Conclusion de l'audit** : le branchement est réalisable **sans couplage** et **sans
modification** des workflows métier. Feu vert pour l'implémentation G1.3 (shadow, gated).
