# G1.4A — 00 · Audit

> **Objet** : relire G0.x → G1.4 et cartographier les briques de contrôle existantes AVANT
> de construire la plateforme d'expérimentation (couche officielle d'activation progressive).

## 1. Feature Flags existants (base)

`GrowthConfigService` (G0.2) : flags runtime dans `app_settings`, cache 5 s, tout OFF par
défaut. Master `growth.enabled` + flags par moteur (`growth.interests.enabled`,
`growth.recommendations.enabled`, `growth.seoEngine.enabled`, activation reco, …).

> Ces flags sont des **interrupteurs binaires**. G1.4A ajoute une couche **au-dessus** :
> rollout progressif, A/B, audiences, guard rails — sans remplacer les flags.

## 2. Kill Switch existant

`GrowthGovernanceService.killSwitch()` (G0.3) : coupe campaigns/externalCalls/tracking +
monitorOnly. G1.4A ajoute un **kill-switch par expérience** (pause/rollback) + rollback
**automatique** sur guard rails.

## 3. Consommateurs potentiels (Phase 10)

| Module | Sprint | Pourrait consommer |
|--------|--------|--------------------|
| Recommendation Core | G1.2B | variante de scoring/affichage |
| Homepage Shadow | G1.3 | activation progressive de l'affichage |
| Smart Alerts | G1.1 | tri intelligent |
| SEO Engine | G1.4 | publication progressive de pages |
| CRM / Emails / Product Feed | futurs | activation par cohorte |

Tous demanderont **« is feature enabled for this user? »** via `FeatureDecisionService`
(exporté) — **sans connaître** l'expérimentation.

## 4. Dashboards existants

Chaque moteur a son dashboard admin (`/api/admin/growth/*`). G1.4A ajoute
`/api/admin/growth/experiments*` (chemins distincts, aucune collision).

## 5. Décisions d'architecture

1. **Nouveau module** `growth-experiments`, 100 % additif, gaté `growth.experiments.enabled`
   (OFF). **Aucune expérimentation active** à la livraison.
2. **8 tables** (`growth_experiment(s)_*`).
3. **Moteurs déterministes** : traffic splitter (hachage stable), audience matching, state
   machine — purs, testables.
4. **`FeatureDecisionService` exporté** = contrat unique des consommateurs.
5. **Rollback automatique** via guard rails (cron gaté).
6. Ne modifie **aucun** moteur existant (aucun consommateur n'est câblé en G1.4A).

## 6. Risques & mitigations

| Risque | Mitigation |
|--------|-----------|
| Activation accidentelle | Tout OFF + `decide()` renvoie control si plateforme OFF |
| Affectation instable | Hachage déterministe + persistance des affectations |
| Impact perf | Décision O(1) + cache d'affectation ; consommateurs non câblés |
| Changement visible | Aucun consommateur branché ; `enabled=false` par défaut |
| Régression | 100 % additif ; tests + smoke |

**Conclusion** : construction réalisable **sans couplage** et **sans activation**. Feu vert.
