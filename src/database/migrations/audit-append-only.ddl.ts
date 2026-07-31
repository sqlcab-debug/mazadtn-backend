/**
 * P0-7 — Append-only audit trail (PHASE 3C, enfin implémentée).
 *
 * DDL ADDITIVE & IDEMPOTENTE pour rendre les 4 tables d'audit immuables via des
 * triggers PostgreSQL `BEFORE UPDATE OR DELETE`. Le comportement est piloté par
 * un MODE porté en base (table `audit_immutability_config`), lu par la fonction
 * trigger — la bascule de mode est donc une opération DB délibérée et
 * progressive, SANS redéploiement de code.
 *
 * Paliers OBLIGATOIRES (jamais OFF→ENFORCE direct) :
 *   OFF      → autorise tout, aucune action
 *   SHADOW   → autorise UPDATE/DELETE + journalise la tentative
 *   WARNING  → autorise + journalise + RAISE WARNING
 *   ENFORCE  → bloque (RAISE EXCEPTION)
 *
 * Mode initial créé = OFF (seed idempotent ON CONFLICT DO NOTHING : un reboot ne
 * réinitialise jamais un mode déjà positionné par un opérateur).
 *
 * Les INSERT ne sont PAS triggés → chaîne de hash / versioning / signatures
 * inchangés ; impact nul sur le chemin chaud.
 *
 * Ce module exporte la DDL sous forme de constantes pour permettre des tests
 * « logique + DDL » sans base réelle (cf. tests/legal/audit-trigger.spec.ts).
 */

export type AuditMode = 'off' | 'shadow' | 'warning' | 'enforce';

/** Les 4 tables append-only protégées (legal_documents EXCLU : mutations légitimes). */
export const AUDIT_APPEND_ONLY_TABLES = [
  'activity_logs',
  'sale_versions',
  'lot_versions',
  'legal_signatures',
] as const;

export interface AppendOnlyDecision {
  /** L'opération UPDATE/DELETE est-elle autorisée ? */
  allow: boolean;
  /** Journalise-t-on la tentative dans audit_immutability_violations ? */
  log: boolean;
  /** Émet-on un RAISE WARNING ? */
  warn: boolean;
  /** Bloque-t-on via RAISE EXCEPTION ? */
  raise: boolean;
}

/**
 * Miroir TS EXACT de la logique de `fn_audit_append_only()` (testé sans DB).
 * - enforce → bloque (raise)
 * - warning → autorise + journalise + warn
 * - shadow  → autorise + journalise
 * - off / inconnu → autorise sans action (fail-open : ne jamais auto-bloquer
 *   l'audit sur une valeur de mode corrompue ; le CHECK garantit déjà la
 *   validité, ceci est une sécurité supplémentaire).
 */
export function appendOnlyDecision(mode: string): AppendOnlyDecision {
  switch (mode) {
    case 'enforce':
      return { allow: false, log: false, warn: false, raise: true };
    case 'warning':
      return { allow: true, log: true, warn: true, raise: false };
    case 'shadow':
      return { allow: true, log: true, warn: false, raise: false };
    case 'off':
    default:
      return { allow: true, log: false, warn: false, raise: false };
  }
}

/** Un statement DDL nommé (label utilisé par MigrationsService.run). */
export interface DdlStatement {
  label: string;
  sql: string;
}

const CONFIG_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS mazadtn.audit_immutability_config (
  id          integer     PRIMARY KEY DEFAULT 1,
  mode        text        NOT NULL DEFAULT 'off',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_immutability_config_singleton CHECK (id = 1),
  CONSTRAINT audit_immutability_config_mode_chk CHECK (mode IN ('off','shadow','warning','enforce'))
)`;

const CONFIG_SEED_SQL = `
INSERT INTO mazadtn.audit_immutability_config (id, mode)
VALUES (1, 'off')
ON CONFLICT (id) DO NOTHING`;

const VIOLATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS mazadtn.audit_immutability_violations (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name    text        NOT NULL,
  operation     text        NOT NULL,
  row_id        text,
  db_user       text        NOT NULL DEFAULT current_user,
  attempted_at  timestamptz NOT NULL DEFAULT now()
)`;

const VIOLATIONS_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_audit_immutability_violations_attempted
  ON mazadtn.audit_immutability_violations (attempted_at DESC)`;

const FUNCTION_SQL = `
CREATE OR REPLACE FUNCTION mazadtn.fn_audit_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_mode text;
  v_id   text;
BEGIN
  SELECT mode INTO v_mode FROM mazadtn.audit_immutability_config WHERE id = 1;
  v_mode := COALESCE(v_mode, 'off');
  v_id := COALESCE(OLD.id::text, NEW.id::text);

  IF v_mode = 'enforce' THEN
    RAISE EXCEPTION 'APPEND_ONLY_VIOLATION: % interdit sur %.% (id=%) — table append-only',
      TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME, v_id;
  ELSIF v_mode IN ('shadow','warning') THEN
    INSERT INTO mazadtn.audit_immutability_violations (table_name, operation, row_id, db_user)
      VALUES (TG_TABLE_NAME, TG_OP, v_id, current_user);
    IF v_mode = 'warning' THEN
      RAISE WARNING 'APPEND_ONLY (WARNING): % sur %.% (id=%) — sera bloque en ENFORCE',
        TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME, v_id;
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- off (ou valeur inattendue) : autorise sans action
  RETURN COALESCE(NEW, OLD);
END;
$fn$`;

function triggerSql(table: string): string {
  return `
DROP TRIGGER IF EXISTS trg_${table}_append_only ON mazadtn.${table};
CREATE TRIGGER trg_${table}_append_only
  BEFORE UPDATE OR DELETE ON mazadtn.${table}
  FOR EACH ROW EXECUTE FUNCTION mazadtn.fn_audit_append_only()`;
}

/**
 * Séquence DDL complète (ordre important : config → violations → fonction →
 * triggers). Tout est idempotent (IF NOT EXISTS / CREATE OR REPLACE / DROP IF
 * EXISTS) et additif.
 */
export const AUDIT_APPEND_ONLY_STATEMENTS: DdlStatement[] = [
  { label: 'audit_immutability_config', sql: CONFIG_TABLE_SQL },
  { label: 'audit_immutability_config_seed', sql: CONFIG_SEED_SQL },
  { label: 'audit_immutability_violations', sql: VIOLATIONS_TABLE_SQL },
  { label: 'audit_immutability_violations_idx', sql: VIOLATIONS_INDEX_SQL },
  { label: 'fn_audit_append_only', sql: FUNCTION_SQL },
  ...AUDIT_APPEND_ONLY_TABLES.map((t) => ({
    label: `trg_${t}_append_only`,
    sql: triggerSql(t),
  })),
];

/** SQL de rollback (Niveau 2 — suppression complète). Non exécuté par défaut. */
export const AUDIT_APPEND_ONLY_ROLLBACK_SQL: string[] = [
  ...AUDIT_APPEND_ONLY_TABLES.map(
    (t) => `DROP TRIGGER IF EXISTS trg_${t}_append_only ON mazadtn.${t}`,
  ),
  'DROP FUNCTION IF EXISTS mazadtn.fn_audit_append_only()',
  // Tables techniques conservées par défaut (inertes). Pour tout supprimer :
  // 'DROP TABLE IF EXISTS mazadtn.audit_immutability_violations',
  // 'DROP TABLE IF EXISTS mazadtn.audit_immutability_config',
];

/** SQL de neutralisation (Niveau 1 — réversible, sans DROP). */
export const AUDIT_APPEND_ONLY_DISABLE_SQL =
  "UPDATE mazadtn.audit_immutability_config SET mode = 'off', updated_at = now() WHERE id = 1";
