#!/usr/bin/env bash
# =====================================================================================================
# ROLLBACK — Bailiff Document Checklist (Étape 3A)
# =====================================================================================================
# PRÉPARÉ, NON UTILISÉ : aucun déploiement n'a eu lieu pour l'Étape 3A. Ce script est prêt pour une
# future activation. Il ne SUPPRIME JAMAIS les tables/données additives (rollback = applicatif).
#
# Priorités :
#   Niveau 1 (--disable-feature)          : désactive checklist + blocage (flags OFF). Le plus rapide.
#   Niveau 2 (--to-previous-frontend-task): restaure la task definition frontend précédente.
#   Niveau 3 (--to-previous-backend-task) : restaure la task definition backend précédente.
#
# Options : --dry-run  --disable-feature  --to-previous-frontend-task  --to-previous-backend-task
#           --release-id <id>
#
# ⚠️ À l'activation, renseigner PREV_BACKEND_TASK / PREV_FRONTEND_TASK avec les ARN capturés dans
#    docs/deployment/bailiff-v3-step3-prod-baseline.md AVANT tout déploiement.
# =====================================================================================================
set -euo pipefail

export PYTHONIOENCODING=utf-8
export AWS_PAGER=""
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-eu-west-3}"
export MSYS_NO_PATHCONV=1

CLUSTER="mazadtn-prod-cluster"
BACKEND_SERVICE="mazadtn-prod-backend"
FRONTEND_SERVICE="mazadtn-prod-frontend"

# À RENSEIGNER au moment de l'activation (baseline avant déploiement) :
PREV_BACKEND_TASK=""     # ex: arn:aws:ecs:eu-west-3:814383264208:task-definition/mazadtn-prod-backend:NNN
PREV_FRONTEND_TASK=""    # ex: arn:aws:ecs:eu-west-3:814383264208:task-definition/mazadtn-prod-frontend:NNN

DRY_RUN=0
DO_DISABLE=0
DO_FE=0
DO_BE=0
RELEASE_ID=""

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --disable-feature) DO_DISABLE=1 ;;
    --to-previous-frontend-task) DO_FE=1 ;;
    --to-previous-backend-task) DO_BE=1 ;;
    --release-id) shift; RELEASE_ID="${1:-}" ;;
    --release-id=*) RELEASE_ID="${arg#*=}" ;;
    *) echo "Option inconnue: $arg" ;;
  esac
done

run() { if [ "$DRY_RUN" -eq 1 ]; then echo "[DRY-RUN] $*"; else echo "+ $*"; eval "$@"; fi; }

echo "=== Rollback Bailiff Document Checklist (release=${RELEASE_ID:-n/a}, dry-run=${DRY_RUN}) ==="

# ── Niveau 1 : désactiver les flags (checklist + blocage) ─────────────────────────────────────
# Backend : les flags sont des variables d'environnement de la task definition. La désactivation
# la plus sûre = redéployer la task definition backend précédente (Niveau 3), OU enregistrer une
# révision identique avec BAILIFF_DOCUMENT_CHECKLIST_ENABLED=false + BAILIFF_DOCUMENT_BLOCKING_ENABLED=false.
# Frontend : le flag est build-time (VITE_BAILIFF_DOCUMENT_CHECKLIST_ENABLED) → revenir au build
# précédent (Niveau 2). Par défaut, tous les flags sont OFF : l'inaction restaure déjà le placeholder.
if [ "$DO_DISABLE" -eq 1 ]; then
  echo "[N1] Désactivation des flags checklist + blocage."
  echo "     Backend : appliquer BAILIFF_DOCUMENT_CHECKLIST_ENABLED=false + BAILIFF_DOCUMENT_BLOCKING_ENABLED=false"
  echo "               (via nouvelle révision de task-def ou restauration N3)."
  echo "     Frontend : restaurer le build précédent (VITE_BAILIFF_DOCUMENT_CHECKLIST_ENABLED absent → OFF) → N2."
fi

# ── Niveau 2 : restaurer la task definition frontend précédente ───────────────────────────────
if [ "$DO_FE" -eq 1 ]; then
  if [ -z "$PREV_FRONTEND_TASK" ]; then echo "[N2] ERREUR: PREV_FRONTEND_TASK non renseigné (voir baseline)."; exit 2; fi
  echo "[N2] Restauration frontend → $PREV_FRONTEND_TASK"
  run "aws ecs update-service --cluster $CLUSTER --service $FRONTEND_SERVICE --task-definition $PREV_FRONTEND_TASK --force-new-deployment >/dev/null"
  echo "     (puis invalidation CloudFront /* sur E2HYH692MTPULH si nécessaire)"
fi

# ── Niveau 3 : restaurer la task definition backend précédente ────────────────────────────────
if [ "$DO_BE" -eq 1 ]; then
  if [ -z "$PREV_BACKEND_TASK" ]; then echo "[N3] ERREUR: PREV_BACKEND_TASK non renseigné (voir baseline)."; exit 2; fi
  echo "[N3] Restauration backend → $PREV_BACKEND_TASK"
  run "aws ecs update-service --cluster $CLUSTER --service $BACKEND_SERVICE --task-definition $PREV_BACKEND_TASK --force-new-deployment >/dev/null"
fi

echo "=== Terminé. Les tables additives (legal_document_requirements, sale_legal_documents,"
echo "    sale_legal_document_history) sont CONSERVÉES (jamais supprimées automatiquement). ==="
