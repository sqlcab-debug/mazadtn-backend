# Phase 5C-PROD — 09 · Operator Checklist (avant --execute)

Cocher AVANT d'ouvrir la fenêtre d'exécution réelle (§86) :

- [ ] Opérateur humain présent et disponible **≥ 6 h continues**.
- [ ] Identité AWS vérifiée (`aws sts get-caller-identity` = compte 814383264208, eu-west-3, PROD).
- [ ] Fenêtre business revue (aucune clôture de vente critique imminente ; classification ≠ HIGH_RISK).
- [ ] Revision de rollback connue (task definition ECS courante = `preDeployRevision`).
- [ ] Point de restauration RDS connu (backup auto + snapshot manuel pré-canary planifié).
- [ ] Dashboards CloudWatch ouverts (ECS CPU/mém, RDS CPU/connexions/IOPS/latence, logs).
- [ ] Commande **emergency-stop** prête et testée (`--emergency-stop`).
- [ ] Watchdog planifié (`--watchdog` toutes les ~5 min) pendant la fenêtre.
- [ ] Escalade on-call disponible si applicable.
- [ ] RealFlagDriver câblé + `PHASE5C_ALLOW_EXECUTE=1` (décision explicite).
- [ ] Confirmation exacte prête : `MAZADTN-PHASE5C-PROD`.

Rappels permanents : ML OFF, event-driven OFF, backfill OFF, 0 dépense pub. En cas de doute → emergency-stop (fail-safe = collecte OFF, business intact).

## Addendum — résilience credential (Phase 5C auth hardening)
- [ ] Source du credential prête (env `PHASE5C_ADMIN_TOKEN`, jamais en repo/CLI).
- [ ] MFA satisfaite au login (compte admin enrôlé MFA).
- [ ] Expiration du token vérifiée (`--status` → state VALID, remainingSeconds suffisant).
- [ ] Horizon de contrôle ≈ 11h > TTL 8h **compris** → plan de **réauth humaine** avant expiration.
- [ ] Capacité de mutation d'urgence prête (POST /admin/growth/flags autorisé pour ce compte).
- [ ] Shutdown proactif compris : si réauth non fournie à temps → le runner désactive temporal AVANT expiration (contrôle jamais perdu).
- [ ] Watchdog planifié avec accès au credential (kill possible en perte de supervision).
- [ ] Plan de réauth opérateur connu (relogin MFA → réinjecter le token en mémoire, `--resume`).
