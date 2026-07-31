/**
 * P0-2 — MigrationRunner : visibilité des erreurs, compteurs, schema_migrations,
 * cadre versionné (skip), mode strict. Testé sans base réelle (query mockée).
 */
import { MigrationRunner } from '../../src/database/migrations/migration-runner';

const SAVED = { ...process.env };

function makeRunner(opts: {
  failOn?: string;
  errorMessage?: string;
  versionedApplied?: boolean;
} = {}) {
  const queries: { sql: string; params?: any[] }[] = [];
  const logs = { log: [] as string[], warn: [] as string[], error: [] as string[] };
  const query = jest.fn(async (sql: string, params?: any[]) => {
    queries.push({ sql, params });
    if (/INSERT INTO mazadtn\.schema_migrations/i.test(sql)) return [];
    if (/CREATE TABLE IF NOT EXISTS mazadtn\.schema_migrations/i.test(sql)) return [];
    if (/SELECT success FROM mazadtn\.schema_migrations/i.test(sql)) {
      return opts.versionedApplied ? [{ success: true }] : [];
    }
    if (opts.failOn && sql.includes(opts.failOn)) {
      throw new Error(opts.errorMessage || 'boom');
    }
    return [];
  });
  const logger = {
    log: (m: string) => logs.log.push(m),
    warn: (m: string) => logs.warn.push(m),
    error: (m: string) => logs.error.push(m),
  };
  const runner = new MigrationRunner(query, logger, () => 0);
  return { runner, query, queries, logs };
}

describe('P0-2 — MigrationRunner', () => {
  afterEach(() => {
    process.env = { ...SAVED };
  });

  it('run() success: compte, log ✓, trace schema_migrations (success=true)', async () => {
    const { runner, queries } = makeRunner();
    await runner.run('seller_sales table', 'CREATE TABLE x');
    expect(runner.stats.success).toBe(1);
    expect(runner.stats.failed).toBe(0);
    expect(queries.some((q) => q.sql === 'CREATE TABLE x')).toBe(true);
    const insert = queries.find((q) => /INSERT INTO mazadtn\.schema_migrations/.test(q.sql));
    expect(insert).toBeDefined();
    expect(insert!.params?.[2]).toBe(true); // success flag
  });

  it('run() échec: message COMPLET (plus de .slice 120), ERROR, trace success=false', async () => {
    const longMsg = 'E'.repeat(300);
    const { runner, logs, queries } = makeRunner({ failOn: 'FAILSQL', errorMessage: longMsg });
    await runner.run('badlabel', 'FAILSQL ALTER ...');
    expect(runner.stats.failed).toBe(1);
    // message complet conservé (non tronqué à 120)
    expect(runner.stats.unexpectedErrors[0]).toContain(longMsg);
    expect(runner.stats.unexpectedErrors[0].length).toBeGreaterThan(120);
    expect(logs.error.join(' ')).toContain('badlabel');
    const insert = queries.find((q) => /INSERT INTO mazadtn\.schema_migrations/.test(q.sql));
    expect(insert!.params?.[2]).toBe(false); // success=false enregistré
  });

  it('runVersioned: SKIP si déjà appliquée', async () => {
    const { runner, queries } = makeRunner({ versionedApplied: true });
    await runner.runVersioned({ id: 'v1', up: 'UP_SQL', down: 'DOWN_SQL' });
    expect(runner.stats.skipped).toBe(1);
    expect(runner.stats.success).toBe(0);
    expect(queries.some((q) => q.sql === 'UP_SQL')).toBe(false); // up non exécuté
  });

  it('runVersioned: exécute up() si non appliquée', async () => {
    const { runner, queries } = makeRunner({ versionedApplied: false });
    await runner.runVersioned({ id: 'v2', up: 'UP_SQL_2', down: 'DOWN' });
    expect(runner.stats.skipped).toBe(0);
    expect(runner.stats.success).toBe(1);
    expect(queries.some((q) => q.sql === 'UP_SQL_2')).toBe(true);
  });

  it('mode strict OFF (défaut): un échec ne bloque pas le boot', async () => {
    process.env.MIGRATIONS_STRICT = 'false';
    const { runner } = makeRunner({ failOn: 'X', errorMessage: 'e' });
    await runner.run('a', 'X');
    expect(runner.stats.failed).toBe(1);
    expect(() => runner.assertNoFailuresIfStrict()).not.toThrow();
  });

  it('mode strict ON: un échec fait échouer le boot (refus de démarrer)', async () => {
    process.env.MIGRATIONS_STRICT = 'true';
    const { runner } = makeRunner({ failOn: 'X', errorMessage: 'e' });
    await runner.run('a', 'X');
    expect(() => runner.assertNoFailuresIfStrict()).toThrow(/MIGRATIONS_STRICT/);
  });

  it('mode strict ON sans échec: ne bloque pas', async () => {
    process.env.MIGRATIONS_STRICT = 'true';
    const { runner } = makeRunner();
    await runner.run('ok', 'CREATE TABLE y');
    expect(runner.stats.failed).toBe(0);
    expect(() => runner.assertNoFailuresIfStrict()).not.toThrow();
  });

  it('ensureSchemaMigrationsTable émet le CREATE TABLE de traçabilité', async () => {
    const { runner, queries } = makeRunner();
    await runner.ensureSchemaMigrationsTable();
    expect(
      queries.some((q) => /CREATE TABLE IF NOT EXISTS mazadtn\.schema_migrations/.test(q.sql)),
    ).toBe(true);
  });
});
