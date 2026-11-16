# PREPROD — 12 · Phase 5C Entry Criteria (§59/§67)

Le PREPROD est prêt à **relancer Phase 5C** (soak réel ≥ 6 h) seulement quand **tout** est YES :

| Critère | Requis | État aujourd'hui |
|---|---|---|
| Managed PREPROD exists | YES | **NO** (plan prêt, non appliqué) |
| Persistent | YES | NO (non créé) |
| Managed DB | YES | NO (RDS PREPROD non créée) |
| Backup | YES | NO (dépend de la création) |
| Real scheduler | YES | prêt (code) ; nécessite backend PREPROD déployé |
| Real clock | YES | idem |
| Observability | YES | conçue ; à câbler runtime |
| Kill switch | YES | **prêt** (flags) |
| PII-safe data | YES | politique prête (doc 07) ; non chargée |
| Ready for ≥6h soak | YES | **NO** (dépend de la création + apply) |

## Verdict d'entrée
**NOT READY** pour Phase 5C tant que le PREPROD managé n'est pas **appliqué** (apply autorisé requis, §45). Une fois créé + smoke OK → relancer Phase 5C (DDL → manual capture → **soak réel ≥ 6 h** → cycles/drift/restart/alertes runtime → GO/NO-GO PROD).
