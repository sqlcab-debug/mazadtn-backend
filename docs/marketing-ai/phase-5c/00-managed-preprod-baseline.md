# Phase 5C — 00 · Managed PREPROD Baseline & BLOCKER

## Objectif (§3)
Établir FACTUELLEMENT l'existence d'un **PREPROD managé** et, à défaut, STOP + verdict **NO-GO PROD COLLECTION** + plan de création. Interdit de remplacer PREPROD par le local (§3), de faker un soak (§11/§12), ou de présenter du local pour du PREPROD (§65).

## Git safety (§1)
- Branche : `feat/pv-huissier-content`. Aucune opération destructive. Phase 5C = certification, aucune nouvelle fonctionnalité (§2).

## Découverte FACTUELLE de l'environnement (§3/§4) — preuves
| Vérification | Résultat | Preuve |
|---|---|---|
| IaC — environnements séparés | **NON** | `infrastructure/terraform/*.tf` : jeu unique de ressources ; `variable "environment"` **appliqué = `prod`** (`Environment = "prod"`). Aucune ressource `staging`/`preprod`. |
| `preprod`/`staging` dans le code IaC | **Aucun** | `grep -rin preprod\|staging terraform/*.tf` → seule une *description* de variable liste « prod, staging, dev » comme valeurs possibles ; aucune n'est provisionnée hormis prod. |
| docker-compose / compose | **Absent** | aucun fichier compose sous `C:\MazadTN-WSL`. |
| `.env.preprod` / `.env.staging` | **Absent** | seuls `.env` (local dev), `.env.example`, `.env.txt`. |
| `.env` local | **DEV local** | `NODE_ENV=development`, `DB_HOST=127.0.0.1`, `DB_PORT=5432`, `DB_NAME=mazadtn`. |
| DB locale persistante en marche | **NON** | Docker Desktop **arrêté** (Windows) → aucune DB locale up. |
| `dev-clone-plan/` | **PLAN, non exécuté** | `PHASE-LOCAL-PLAN.md` : « Environnement de développement **local** … `C:\MazadTN-DEV\` … AWS READ-ONLY … aucune ressource AWS créée ». C'est un plan de **DEV local**, pas un PREPROD managé. |
| `local-dev-setup/` | **Scripts** | provisioning + logs de build ; pas un service en fonctionnement. |

## Conclusion (§3/§58)
**MANAGED_PREPROD_NOT_AVAILABLE.** Un seul environnement managé existe : **PROD** (terraform `environment=prod`). Aucun PREPROD/staging n'est déployé ni joignable. Le seul « non-prod » disponible est **local éphémère** (utilisé en Phase 5B) — **explicitement refusé** comme substitut ici (§3/§65).

## Conséquence
- **STOP.** La certification Phase 5C (PREPROD managé + soak temps-réel ≥ 6 h à horloge réelle) **ne peut pas** être réalisée dans cet environnement.
- Aucun soak n'est exécuté ni simulé (§11/§12). Aucune écriture dans une DB « PREPROD » (il n'en existe pas). PROD **non touchée**.
- Livrable de cette phase : le **plan de création du PREPROD managé** (ci-dessous), la reco de config PROD (doc 13) et le runbook de rollout PROD (doc 14) — des **plans**, pas des résultats de soak.

## Plan de création du PREPROD managé (à réaliser avant de reprendre Phase 5C)
1. **IaC multi-environnements** : paramétrer le terraform existant par `environment` (prod|preprod) — workspaces ou dossier `envs/preprod/` réutilisant les mêmes modules (ECS/ALB/RDS/CloudFront/Route53), tags `Environment=preprod`, noms/DNS distincts (`preprod-api.mazadtn.com`, `preprod-admin.mazadtn.com`).
2. **RDS PREPROD** : instance séparée (t3.micro suffit), **backups automatiques activés** (prérequis §6), schéma via migrations au boot.
3. **Données** : fixtures ou **données anonymisées** (jamais de PII PROD brute, §5/§47) — pipeline d'anonymisation (cf. `scripts/anonymize-nonprod.js`).
4. **Services** : ECS services backend + admin PREPROD (images identiques à prod), `NODE_ENV=preprod`, secrets PREPROD dédiés (jamais les valeurs prod).
5. **Scheduler réel** : le backend PREPROD exécute son propre `@nestjs/schedule` (horloge réelle) — prérequis du soak (§11).
6. **Observabilité** : CloudWatch (logs + métriques) PREPROD ; dashboards temporels.
7. **Accès** : URL/creds PREPROD fournis à l'exécutant de Phase 5C.

Une fois ce PREPROD **réellement déployé et joignable**, reprendre Phase 5C (docs 02→12 : DDL, manual capture, **soak réel ≥ 6 h**, cycles à cadence réelle, drift, restart, alertes runtime, observabilité runtime, kill-switch).
