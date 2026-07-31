#!/usr/bin/env bash
# =============================================================================
# MazadTN PostgreSQL Encrypted Backup Script
# =============================================================================
#
# Usage:
#   chmod +x scripts/backup.sh
#   ./scripts/backup.sh
#
# Required environment variables (set in .env or export before running):
#   DB_HOST           — PostgreSQL host (default: localhost)
#   DB_PORT           — PostgreSQL port (default: 5432)
#   DB_USER           — Database user
#   DB_PASSWORD       — Database password
#   DB_NAME           — Database name
#   BACKUP_PASSPHRASE — GPG symmetric encryption passphrase (REQUIRED)
#   BACKUP_DIR        — Directory to store backups (default: /var/backups/mazadtn)
#
# The backup is:
#   1. Dumped with pg_dump in custom format (compressed, faster restore)
#   2. Encrypted with GPG symmetric AES-256 encryption
#   3. Named with a timestamp: mazadtn_YYYYMMDD_HHMMSS.dump.gpg
#   4. Rotated: only the last 7 daily backups are kept
#
# Restore procedure:
#   gpg --decrypt mazadtn_YYYYMMDD_HHMMSS.dump.gpg > restore.dump
#   pg_restore -h $DB_HOST -U $DB_USER -d $DB_NAME -F c restore.dump
#
# =============================================================================

set -euo pipefail

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_USER="${DB_USER:?'DB_USER is required'}"
DB_NAME="${DB_NAME:?'DB_NAME is required'}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/mazadtn}"
RETENTION_DAYS=7
LOG_FILE="${BACKUP_DIR}/backup.log"

TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
DUMP_FILE="${BACKUP_DIR}/mazadtn_${TIMESTAMP}.dump"
ENCRYPTED_FILE="${DUMP_FILE}.gpg"

# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------
if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  echo "[ERROR] BACKUP_PASSPHRASE environment variable is not set." >&2
  echo "        Set it in your .env file or export it before running this script." >&2
  exit 1
fi

if ! command -v pg_dump &> /dev/null; then
  echo "[ERROR] pg_dump is not installed or not in PATH." >&2
  exit 1
fi

if ! command -v gpg &> /dev/null; then
  echo "[ERROR] gpg is not installed or not in PATH." >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Setup
# ---------------------------------------------------------------------------
mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "${LOG_FILE}"
}

log "=========================================="
log "MazadTN Database Backup — ${TIMESTAMP}"
log "=========================================="
log "Database: ${DB_NAME}@${DB_HOST}:${DB_PORT}"
log "Backup directory: ${BACKUP_DIR}"

# ---------------------------------------------------------------------------
# Step 1: pg_dump
# ---------------------------------------------------------------------------
log "Step 1: Running pg_dump..."

PGPASSWORD="${DB_PASSWORD:-}" pg_dump \
  --host="${DB_HOST}" \
  --port="${DB_PORT}" \
  --username="${DB_USER}" \
  --dbname="${DB_NAME}" \
  --format=custom \
  --compress=9 \
  --no-password \
  --verbose \
  --file="${DUMP_FILE}" \
  2>> "${LOG_FILE}"

DUMP_SIZE=$(du -sh "${DUMP_FILE}" | cut -f1)
log "Step 1: Dump complete. Size: ${DUMP_SIZE}"

# ---------------------------------------------------------------------------
# Step 2: GPG encryption
# ---------------------------------------------------------------------------
log "Step 2: Encrypting backup with GPG (AES-256)..."

echo "${BACKUP_PASSPHRASE}" | gpg \
  --batch \
  --yes \
  --passphrase-fd 0 \
  --symmetric \
  --cipher-algo AES256 \
  --output "${ENCRYPTED_FILE}" \
  "${DUMP_FILE}"

# Remove unencrypted dump immediately
rm -f "${DUMP_FILE}"

ENCRYPTED_SIZE=$(du -sh "${ENCRYPTED_FILE}" | cut -f1)
log "Step 2: Encryption complete. Encrypted size: ${ENCRYPTED_SIZE}"
log "        Encrypted file: ${ENCRYPTED_FILE}"

# Set restrictive permissions on the encrypted backup
chmod 600 "${ENCRYPTED_FILE}"

# ---------------------------------------------------------------------------
# Step 3: Rotation — keep only last N daily backups
# ---------------------------------------------------------------------------
log "Step 3: Rotating old backups (keeping last ${RETENTION_DAYS})..."

# List all encrypted backup files, sorted by modification time (oldest first)
BACKUP_COUNT=$(find "${BACKUP_DIR}" -name "mazadtn_*.dump.gpg" -type f | wc -l)
log "        Found ${BACKUP_COUNT} backup file(s)"

if [ "${BACKUP_COUNT}" -gt "${RETENTION_DAYS}" ]; then
  TO_DELETE=$((BACKUP_COUNT - RETENTION_DAYS))
  log "        Deleting ${TO_DELETE} old backup(s)..."

  find "${BACKUP_DIR}" -name "mazadtn_*.dump.gpg" -type f \
    | sort \
    | head -n "${TO_DELETE}" \
    | while read -r OLD_BACKUP; do
        log "        Deleting: ${OLD_BACKUP}"
        rm -f "${OLD_BACKUP}"
      done
fi

REMAINING=$(find "${BACKUP_DIR}" -name "mazadtn_*.dump.gpg" -type f | wc -l)
log "Step 3: Rotation complete. ${REMAINING} backup(s) retained."

# ---------------------------------------------------------------------------
# Step 4: Summary
# ---------------------------------------------------------------------------
log "=========================================="
log "Backup completed successfully."
log "File: ${ENCRYPTED_FILE}"
log "Size: ${ENCRYPTED_SIZE}"
log "=========================================="

exit 0
