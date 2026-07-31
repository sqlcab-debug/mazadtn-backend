/**
 * P0-2 — Runner de migrations observable & traçable.
 *
 * Remplace le masquage silencieux des erreurs (`.slice(0,120)` + warn) par :
 *  - un log ERROR avec le message COMPLET (les DO $$ absorbent l'attendu côté
 *    SQL ⇒ toute erreur remontant ici est INATTENDUE) ;
 *  - des compteurs success / failed / skipped ;
 *  - une trace en base (`mazadtn.schema_migrations`) ;
 *  - un mode strict (MIGRATIONS_STRICT=true) qui fait échouer le boot si une
 *    migration a échoué (défaut OFF → non-régressif).
 *
 * Les 33 blocs legacy de migrations.service.ts restent INCHANGÉS (réécriture =
 * P1). Le cadre `runVersioned()` sert aux NOUVELLES migrations (up/down).
 *
 * Extrait en module pour être testable sans base réelle.
 */
import * as crypto from 'crypto';

export interface MigrationStats {
  success: number;
  failed: number;
  skipped: number;
  unexpectedErrors: string[];
}

/** Migration versionnée (nouvelles migrations). down() = rollback CONTRÔLÉ. */
export interface VersionedMigration {
  id: string;
  up: string;
  down: string;
}

export type QueryFn = (sql: string, params?: any[]) => Promise<any>;

export interface MigrationLogger {
  log(message: string): void;
  warn(message: string): void;
  error(message: string, trace?: string): void;
}

export const SCHEMA_MIGRATIONS_DDL = `
CREATE TABLE IF NOT EXISTS mazadtn.schema_migrations (
  id          text        PRIMARY KEY,
  checksum    text        NOT NULL,
  applied_at  timestamptz NOT NULL DEFAULT now(),
  success     boolean     NOT NULL DEFAULT true,
  duration_ms integer,
  error       text
)`;

export function isMigrationsStrict(): boolean {
  return (process.env.MIGRATIONS_STRICT || 'false').toLowerCase() === 'true';
}

export class MigrationRunner {
  readonly stats: MigrationStats = {
    success: 0,
    failed: 0,
    skipped: 0,
    unexpectedErrors: [],
  };

  constructor(
    private readonly query: QueryFn,
    private readonly logger: MigrationLogger,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  /** Crée la table de traçabilité (best-effort — ne bloque jamais). */
  async ensureSchemaMigrationsTable(): Promise<void> {
    try {
      await this.query(SCHEMA_MIGRATIONS_DDL);
    } catch (err: any) {
      this.logger.warn(
        `[P0-2] schema_migrations table init failed: ${err?.message}`,
      );
    }
  }

  /** Exécute un statement legacy : compte + trace + log ERROR complet si échec. */
  async run(label: string, sql: string): Promise<void> {
    const started = this.clock();
    try {
      await this.query(sql);
      const dur = this.clock() - started;
      this.logger.log(`  ✓ ${label}`);
      this.stats.success++;
      await this.record(label, sql, true, dur, null);
    } catch (err: any) {
      const dur = this.clock() - started;
      // P0-2 : message COMPLET (plus de .slice), niveau ERROR (erreur inattendue).
      const msg = err?.message ?? String(err);
      this.logger.error(`  ✗ ${label} (ÉCHEC INATTENDU): ${msg}`, err?.stack);
      this.stats.failed++;
      this.stats.unexpectedErrors.push(`${label}: ${msg}`);
      await this.record(label, sql, false, dur, msg);
    }
  }

  /**
   * Migration versionnée : SKIP si déjà appliquée avec succès (idempotence par
   * version), sinon exécute up() via run().
   */
  async runVersioned(m: VersionedMigration): Promise<void> {
    try {
      const rows = await this.query(
        `SELECT success FROM mazadtn.schema_migrations WHERE id = $1 LIMIT 1`,
        [m.id],
      );
      if (rows?.[0]?.success === true) {
        this.logger.log(`  ⤼ ${m.id} (déjà appliquée — skip)`);
        this.stats.skipped++;
        return;
      }
    } catch {
      // table absente / erreur de lecture → on tente l'exécution
    }
    await this.run(m.id, m.up);
  }

  /** En mode strict, lève si au moins une migration a échoué (boot refusé). */
  assertNoFailuresIfStrict(): void {
    if (this.stats.failed > 0 && isMigrationsStrict()) {
      throw new Error(
        `[P0-2][MIGRATIONS_STRICT] ${this.stats.failed} migration(s) en échec inattendu — refus de démarrer : ${this.stats.unexpectedErrors.join(
          ' | ',
        )}`,
      );
    }
  }

  private async record(
    id: string,
    sql: string,
    success: boolean,
    durationMs: number,
    error: string | null,
  ): Promise<void> {
    try {
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      await this.query(
        `INSERT INTO mazadtn.schema_migrations (id, checksum, applied_at, success, duration_ms, error)
         VALUES ($1, $2, now(), $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET
           checksum = EXCLUDED.checksum,
           applied_at = now(),
           success = EXCLUDED.success,
           duration_ms = EXCLUDED.duration_ms,
           error = EXCLUDED.error`,
        [id, checksum, success, durationMs, error],
      );
    } catch (err: any) {
      // tracking best-effort — ne JAMAIS bloquer la migration
      this.logger.warn(
        `[P0-2] schema_migrations write failed for ${id}: ${err?.message}`,
      );
    }
  }
}
