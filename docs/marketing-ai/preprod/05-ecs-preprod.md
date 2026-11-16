# PREPROD — 05 · ECS PREPROD (§19-§24, §25)

## Services (ECS/Fargate, comme PROD)
- **backend** PREPROD : task def + service + logs + secrets **séparés** (préfixe `mazadtn-preprod-*`), `NODE_ENV=preprod`, port 3000, 0,5 vCPU / 1 GB, desired=1.
- **admin** PREPROD : idem, port 80, 0,25 vCPU / 0,5 GB, desired=1. Pointe **exclusivement** vers l'API PREPROD (build `VITE_API_URL=https://preprod-api…`).
- **frontend/www** PREPROD (§25) : **optionnel** pour Phase 5C. La certification (collecteur temporel + admin ML Readiness) n'exige que **backend + admin**. www PREPROD peut être ajouté plus tard pour des E2E métier publics. → documenté comme non requis pour l'entrée Phase 5C.

## NODE_ENV=preprod : sûreté prouvée (§20/§21/§22) — corrigé côté code
- `app.module.ts` : `synchronize` = **false** pour preprod (DDL par migrations, comme PROD).
- `app.module.ts` : `ssl` RDS activé pour preprod.
- `security.config.ts` : `isProduction()` **inclut preprod** → JWT obligatoire, MFA, IP mode, signatures = **même posture que PROD** (§23). Jamais plus faible.
- Test : `tests/security/preprod-env-safety.spec.ts` (4/4) verrouille ce contrat.
- **Aucune** modification du parcours auth admin / MFA (§23).

## Scheduler réel (§59 / prérequis soak)
Le backend PREPROD exécute son propre `@nestjs/schedule` (horloge réelle) → prérequis du soak Phase 5C (`@Cron` toutes les 30 min réelles).

## Images
Backend/admin taguées `preprod`, poussées vers ECR (`mazadtn-preprod-*` ou repos existants avec tag preprod).
