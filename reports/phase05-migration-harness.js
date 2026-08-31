/* Phase 0.5 GATE 2B — Migration applicative via TypeORM DataSource (exécuté dans WSL
 * contre le Postgres conteneur). Prouve : connexion TypeORM + exécution de la DDL source
 * + idempotence (2e passe) + sémantique attribution/favoris + existence des tables. */
'use strict';
const fs = require('fs');
const path = require('path');
const { DataSource } = require('typeorm');

const DIR = path.resolve(__dirname);
const ddlSql = fs.readFileSync(path.join(DIR, 'phase05-ddl.sql'), 'utf8');
const testsSql = fs
  .readFileSync(path.join(DIR, 'phase05-tests.sql'), 'utf8')
  .split('\n')
  .filter((l) => !l.trim().startsWith('\\')) // retire les méta-commandes psql (\set)
  .join('\n');

(async () => {
  const ds = new DataSource({
    type: 'postgres',
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    username: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || 'test',
    database: process.env.PGDATABASE || 'mazadtn_test',
    synchronize: false,
    entities: [],
    logging: false,
  });
  try {
    await ds.initialize();
    console.log('TYPEORM_CONNECTED');
    // Application-level migration (le même wrapper dataSource.query que MigrationsService).
    await ds.query(ddlSql);
    console.log('MIGRATION_PASS_1_OK');
    await ds.query(ddlSql); // 2e passe = idempotence
    console.log('MIGRATION_IDEMPOTENCE_OK');
    // Sémantique attribution/favoris (RAISE EXCEPTION → throw si échec).
    await ds.query(testsSql);
    console.log('BEHAVIOR_ASSERTIONS_OK');
    // Existence des 4 tables Phase 0.5.
    const rows = await ds.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='mazadtn' AND table_name IN
       ('growth_visitor_session','growth_attribution_touch','growth_identity_link','lot_favorites')
       ORDER BY table_name`,
    );
    console.log('TABLES_PRESENT=' + rows.map((r) => r.table_name).join(','));
    if (rows.length !== 4) throw new Error('missing tables: ' + rows.length);
    console.log('GATE2B_MIGRATION_HARNESS_PASS');
    await ds.destroy();
    process.exit(0);
  } catch (e) {
    console.error('HARNESS_FAIL:', e.message);
    try { await ds.destroy(); } catch (_) {}
    process.exit(1);
  }
})();
