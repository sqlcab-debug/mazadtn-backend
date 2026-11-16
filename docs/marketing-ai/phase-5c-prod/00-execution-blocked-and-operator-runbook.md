# Phase 5C-PROD — Execution Blocked (honest) + Operator Runbook

## Décision
**Phase 5C-PROD n'est PAS exécutée dans cette session.** Aucun déploiement, aucune DDL PROD, aucune activation. **PROD non touchée, 0 fabrication, ML OFF.**

## Pourquoi (factuel, §3/§4/§25/§26)
1. **`terraform` ABSENT** dans la session (§3 : outils requis absents → STOP).
2. **Soak réel ≥ 6 h impossible dans un tour interactif** : 6 heures d'horloge réelle ne peuvent pas s'écouler ici, et la **simulation est interdite** (§25/§26). Le cœur obligatoire de la certification ne peut donc PAS être obtenu dans cette session.
3. **Déploiement + DDL sur la PROD vivante** (plateforme d'enchères réelle, utilisateurs/bids/argent réels) = action **difficilement réversible et à effet externe**. Elle exige une **fenêtre de maintenance surveillée de 6 h+** avec go/stop humain à chaque étape et capacité de rollback immédiate — pas un tour de chat. Laisser PROD en canari « à moitié certifié » en fin de tour serait dangereux.
4. `aws` CLI + `~/.aws` présents, mais cela **élève** l'exigence de prudence (ces creds atteignent potentiellement la PROD) ; ce n'est pas une autorisation d'exécuter un déploiement PROD aveugle.

> Note honnête : `AWS_ACCESS_KEY_ID` non défini en env, mais `~/.aws/credentials`/`config` existent. Aucun appel AWS n'a été émis (identité PROD **déclarée depuis l'IaC** : `environment=prod`, `eu-west-3`, `mazadtn-prod-*`, RDS `mazadtn-prod-postgres`). `TARGET = PROD`, `MODE = CONTROLLED CANARY` — **non exécuté**.

## Ce qui est PRÊT (homologué, réutilisable tel quel)
- Code temporal (module `temporal-collection`) : build **exit 0**, **27/27** unit, HTTP E2E + idempotence DDL prouvés (Phase 5).
- DDL additive/idempotente (`temporal-collection.ddl.ts`) : preuve psql double-apply 0 erreur (Phase 5).
- Flags OFF par défaut ; kill-switch = flags.
- Sûreté `NODE_ENV=preprod/prod` (synchronize=false, sécurité durcie) — Phase 5C remediation.

## Operator Runbook — Phase 5C-PROD (à exécuter par un humain dans une fenêtre 6 h+)
> Prérequis : accès ECS/RDS/CloudWatch PROD, capacité rollback, fenêtre hors clôture de vente critique (§6).

1. **git safety** ; déployer l'image backend homologuée (CodeBuild → ECS), **tous flags temporal/ML OFF** (§7). Vérifier health + smoke métier (§8) — régression critique ⇒ rollback app, STOP.
2. **Backup (§4)** : snapshot RDS manuel pré-DDL ; noter ID/timestamp/status. Sans restore prouvé ⇒ STOP.
3. **Baseline T0 (§5)** : mesurer DB (taille/CPU/IOPS/connexions/locks/latences), app (ECS CPU/mém/latence/erreurs), business (ventes/lots actifs, lots < 24 h) — agrégats, **0 PII**.
4. **DDL (§9)** additive, exécutée **2×** → 0 erreur ; re-check santé DB + flows (§10).
5. **Manual capture NOW** (§11) : collector auto OFF. Vérifier snapshots>0, duplicates=0, PII=0, future leakage=0, quality (§12). Impact infra vs T0 → GREEN/AMBER/RED (§13). RED/anomalie ⇒ tout OFF, REMEDIATE (§14).
6. Si GREEN : **enable collector core** (§15), scheduler OFF. Choisir **cadence prudente** (30–60 min) justifiée par lots actifs + durée capture + charge DB (§17).
7. **Enable scheduler** (§18) ; eventDriven/backfill/ML **restent OFF**.
8. Observer **1er cycle** intégralement (§19), assertions intégrité (§20), sécurité business + fail-open (§21), infra vs T0 (§22).
9. **3 cycles** réels PASS (§23) sous conditions d'arrêt dur (§24) ; **horloge réelle uniquement** (§25).
10. **Soak réel ≥ 6 h** (§26/§27) : métriques/cycle, expected vs executed, drift (§28/§29). Restart contrôlé si sûr (§30/§31) sinon NOT_RUN justifié.
11. **Runtime** : prouver métriques réelles (§33) + wiring alertes (§34, sans panne provoquée §35). Data quality (§38), coverage réelle (§39), stockage réel + projection (§40/§41).
12. **Kill-switch** (§52/§53) : disable → 0 nouveau snapshot ; business sain (§54). Re-enable propre, 0 dup, 0 catch-up (§55).
13. **Décision finale** (§56/§57/§58) : GREEN partout ⇒ collector+scheduler ON (eventDriven/backfill/ML OFF) ; sinon rollback logique (sans suppression des snapshots, §59).

## Statut
**REMEDIATE PHASE 5C-PROD** — non exécutable en session (pas de fenêtre 6 h réelle + terraform absent). Le runbook ci-dessus est prêt pour un opérateur humain. ML OFF, PROD intacte.
