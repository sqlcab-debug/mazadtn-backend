# 06 — Admin UI
Panneau `src/components/admin/growth/AIMarketingAssistantPanel.jsx` (réutilise le kit Growth + adminApi + `src/lib/marketingAi/assistantClient.js`). Onglet sidebar « AI Marketing Assistant » (`growth-ai-assistant`) + mapping `AdminContentPanel`.
- Saisie lot + langue + canaux (checkboxes) + variantes ; boutons Score / Analyser / Générer.
- Readiness : score global + sous-dimensions + blocages + actions recommandées.
- Analyse : résumé, points forts, audiences, infos manquantes.
- Drafts par canal ; Approuver (« Approuvé — non publié ») / Rejeter / Regénérer.
- Limites côté backend également (cost guard, RBAC, flags). data-testid pour Playwright. Aucune page blanche (états loading/error gérés). Provider ID absent = NO-OP propre.
