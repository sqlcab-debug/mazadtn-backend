/**
 * P0-7 — DDL des triggers append-only (assertion sans base réelle).
 *
 * Vérifie que la migration génère bien : la table de config (mode + CHECK), le
 * seed OFF idempotent, le journal des violations, la fonction trigger (enforce
 * raise / warning / shadow log / allow), les 4 triggers BEFORE UPDATE OR DELETE
 * idempotents, et le SQL de rollback.
 */
import {
  AUDIT_APPEND_ONLY_STATEMENTS,
  AUDIT_APPEND_ONLY_ROLLBACK_SQL,
  AUDIT_APPEND_ONLY_DISABLE_SQL,
  AUDIT_APPEND_ONLY_TABLES,
} from '../../src/database/migrations/audit-append-only.ddl';

const byLabel: Record<string, string> = Object.fromEntries(
  AUDIT_APPEND_ONLY_STATEMENTS.map((s) => [s.label, s.sql]),
);
const allSql = AUDIT_APPEND_ONLY_STATEMENTS.map((s) => s.sql).join('\n');

describe('P0-7 — append-only DDL', () => {
  it('table de config avec mode CHECK + singleton', () => {
    const sql = byLabel['audit_immutability_config'];
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS mazadtn\.audit_immutability_config/i);
    expect(sql).toMatch(/mode\s+text\s+NOT NULL DEFAULT 'off'/i);
    expect(sql).toMatch(/CHECK \(mode IN \('off','shadow','warning','enforce'\)\)/i);
    expect(sql).toMatch(/CHECK \(id = 1\)/i);
  });

  it('seed mode OFF idempotent (ON CONFLICT DO NOTHING)', () => {
    const sql = byLabel['audit_immutability_config_seed'];
    expect(sql).toMatch(/INSERT INTO mazadtn\.audit_immutability_config/i);
    expect(sql).toMatch(/'off'/);
    expect(sql).toMatch(/ON CONFLICT \(id\) DO NOTHING/i);
    expect(sql).not.toMatch(/'enforce'/i); // jamais ENFORCE par défaut
  });

  it('journal des violations', () => {
    expect(byLabel['audit_immutability_violations']).toMatch(
      /CREATE TABLE IF NOT EXISTS mazadtn\.audit_immutability_violations/i,
    );
  });

  it('fonction trigger : enforce raise, warning, shadow log, allow', () => {
    const fn = byLabel['fn_audit_append_only'];
    expect(fn).toMatch(/CREATE OR REPLACE FUNCTION mazadtn\.fn_audit_append_only/i);
    expect(fn).toMatch(/v_mode = 'enforce'/i);
    expect(fn).toMatch(/RAISE EXCEPTION/i);
    expect(fn).toMatch(/IN \('shadow','warning'\)/i);
    expect(fn).toMatch(/INSERT INTO mazadtn\.audit_immutability_violations/i);
    expect(fn).toMatch(/RAISE WARNING/i);
    expect(fn).toMatch(/RETURN COALESCE\(NEW, OLD\)/i);
  });

  it('un trigger BEFORE UPDATE OR DELETE par table protégée (idempotent)', () => {
    for (const t of AUDIT_APPEND_ONLY_TABLES) {
      const sql = byLabel[`trg_${t}_append_only`];
      expect(sql).toBeDefined();
      expect(sql).toMatch(
        new RegExp(`DROP TRIGGER IF EXISTS trg_${t}_append_only ON mazadtn\\.${t}`, 'i'),
      );
      expect(sql).toMatch(
        new RegExp(
          `CREATE TRIGGER trg_${t}_append_only[\\s\\S]*BEFORE UPDATE OR DELETE[\\s\\S]*ON mazadtn\\.${t}`,
          'i',
        ),
      );
      expect(sql).toMatch(/EXECUTE (FUNCTION|PROCEDURE) mazadtn\.fn_audit_append_only/i);
    }
  });

  it('protège exactement les 4 tables d\'audit', () => {
    expect([...AUDIT_APPEND_ONLY_TABLES].sort()).toEqual(
      ['activity_logs', 'legal_signatures', 'lot_versions', 'sale_versions'],
    );
  });

  it('DDL entièrement idempotente (pas de CREATE TABLE nu)', () => {
    expect(allSql).not.toMatch(/CREATE TABLE (?!IF NOT EXISTS)/i);
  });

  it('rollback : drop des 4 triggers + de la fonction', () => {
    const rb = AUDIT_APPEND_ONLY_ROLLBACK_SQL.join('\n');
    for (const t of AUDIT_APPEND_ONLY_TABLES) {
      expect(rb).toMatch(new RegExp(`DROP TRIGGER IF EXISTS trg_${t}_append_only`, 'i'));
    }
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS mazadtn\.fn_audit_append_only/i);
  });

  it('neutralisation réversible (mode=off, sans DROP)', () => {
    expect(AUDIT_APPEND_ONLY_DISABLE_SQL).toMatch(
      /UPDATE mazadtn\.audit_immutability_config SET mode = 'off'/i,
    );
  });

  it('séquence : config → violations → fonction → triggers', () => {
    const labels = AUDIT_APPEND_ONLY_STATEMENTS.map((s) => s.label);
    expect(labels.indexOf('audit_immutability_config')).toBeLessThan(
      labels.indexOf('fn_audit_append_only'),
    );
    expect(labels.indexOf('fn_audit_append_only')).toBeLessThan(
      labels.indexOf('trg_activity_logs_append_only'),
    );
  });
});
