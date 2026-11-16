# PREPROD — 11 · Rollback

## Rollback applicatif (collecteur)
Kill-switch par flags : `growth.temporalCollection.enabled=false` → arrêt immédiat des captures (no-op), snapshots conservés, métier intact. Sans rollback applicatif.

## Rollback infrastructure PREPROD
- `terraform workspace select preprod` ; `terraform destroy -var-file=preprod.tfvars` détruit **uniquement** les ressources PREPROD (état isolé). `deletion_protection=false` sur la RDS PREPROD le permet.
- Le workspace `default` (PROD) n'est **jamais** touché.

## Garantie PROD
Aucune commande de cette phase ne s'exécute sur PROD. `default`/PROD reste en état inchangé (doc 02).
