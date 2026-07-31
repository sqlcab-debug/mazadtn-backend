/**
 * SPRINT 2 — Tests « logique + DDL » du Security Engine V1, SANS base réelle.
 * Valide : invariants monitor-only, complétude des seeds, idempotence (ON CONFLICT),
 * additivité (aucun DROP/destructif), conformité PII (pas d'IP en clair).
 */
import {
  SECURITY_ENGINE_STATEMENTS,
  SECURITY_RISK_RULES_SEED,
  SECURITY_THRESHOLDS_SEED,
  SECURITY_FEATURE_FLAGS_SEED,
} from './security-engine.ddl';

const allSql = SECURITY_ENGINE_STATEMENTS.map((s) => s.sql).join('\n');

describe('Security Engine V1 — DDL additive', () => {
  const expectedTables = [
    'security_events',
    'ip_reputation_cache',
    'security_decisions',
    'blocked_security_subjects',
    'security_whitelist',
    'security_risk_rules',
    'security_decision_thresholds',
    'security_feature_flags',
    'security_audit_actions',
  ];

  it('crée les 9 tables security_* (CREATE TABLE IF NOT EXISTS)', () => {
    for (const t of expectedTables) {
      expect(allSql).toContain(`CREATE TABLE IF NOT EXISTS mazadtn.${t} (`);
    }
  });

  it('ne crée PAS de table security_alerts (réutilisation de fraud_alerts)', () => {
    expect(allSql).not.toContain('CREATE TABLE IF NOT EXISTS mazadtn.security_alerts');
  });

  it('étend fraud_alerts de façon additive (ADD COLUMN IF NOT EXISTS)', () => {
    expect(allSql).toContain('ALTER TABLE mazadtn.fraud_alerts');
    expect(allSql).toContain('ADD COLUMN IF NOT EXISTS risk_score');
    expect(allSql).toContain('ADD COLUMN IF NOT EXISTS assigned_role');
  });

  it('est 100% additive : aucune opération destructive', () => {
    expect(allSql).not.toMatch(/DROP\s+TABLE/i);
    expect(allSql).not.toMatch(/DROP\s+COLUMN/i);
    expect(allSql).not.toMatch(/TRUNCATE/i);
    expect(allSql).not.toMatch(/DELETE\s+FROM/i);
    // pas de FK dure imposée vers le métier
    expect(allSql).not.toMatch(/REFERENCES\s+mazadtn\./i);
  });

  it('est idempotente : tables/index en IF NOT EXISTS, seeds en ON CONFLICT DO NOTHING', () => {
    const creates = SECURITY_ENGINE_STATEMENTS.filter((s) => /CREATE (TABLE|UNIQUE INDEX|INDEX)/i.test(s.sql));
    for (const s of creates) {
      expect(s.sql).toMatch(/IF NOT EXISTS/i);
    }
    const seeds = SECURITY_ENGINE_STATEMENTS.filter((s) => /INSERT INTO/i.test(s.sql));
    expect(seeds.length).toBe(3);
    for (const s of seeds) {
      expect(s.sql).toMatch(/ON CONFLICT .* DO NOTHING/i);
    }
  });

  it('crée les index demandés (échantillon clé)', () => {
    const idx = [
      'idx_security_events_created_at',
      'idx_security_events_decision',
      'idx_ip_reputation_cache_hash',
      'idx_security_decisions_decision',
      'idx_blocked_subjects_type_value',
      'idx_security_whitelist_type_value',
      'idx_security_risk_rules_category',
      'uq_security_decision_thresholds_decision',
      'idx_security_feature_flags_enabled',
      'idx_security_audit_actions_actor',
    ];
    for (const i of idx) expect(allSql).toContain(i);
  });
});

describe('Security Engine V1 — Seeds monitor-only', () => {
  it('contient exactement les 16 règles de risk scoring', () => {
    expect(SECURITY_RISK_RULES_SEED.length).toBe(16);
    const codes = SECURITY_RISK_RULES_SEED.map((r) => r.code);
    expect(new Set(codes).size).toBe(16); // pas de doublon de code
    expect(codes).toEqual(
      expect.arrayContaining([
        'VPN_DETECTED', 'PROXY_DETECTED', 'TOR_DETECTED', 'DATACENTER_IP',
        'UNUSUAL_COUNTRY', 'SUSPICIOUS_USER_AGENT', 'LOGIN_FAILURES_5_10MIN',
        'API_RATE_20_PER_MIN', 'NEW_ACCOUNT', 'EMAIL_NOT_VERIFIED',
        'PHONE_NOT_VERIFIED', 'KYC_NOT_VALIDATED', 'ADMIN_WITHOUT_MFA',
        'HUISSIER_WITHOUT_MFA', 'MULTI_ACCOUNT_SAME_IP', 'COLLUSION_INDICATOR',
      ]),
    );
  });

  it('toutes les règles sont en monitor_only=true et enabled=true', () => {
    for (const r of SECURITY_RISK_RULES_SEED) {
      expect(r.monitorOnly).toBe(true);
      expect(r.enabled).toBe(true);
      expect(r.scoreValue).toBeGreaterThan(0);
    }
  });

  it('scores conformes à la spécification', () => {
    const byCode = Object.fromEntries(SECURITY_RISK_RULES_SEED.map((r) => [r.code, r.scoreValue]));
    expect(byCode['VPN_DETECTED']).toBe(20);
    expect(byCode['PROXY_DETECTED']).toBe(30);
    expect(byCode['TOR_DETECTED']).toBe(70);
    expect(byCode['DATACENTER_IP']).toBe(25);
    expect(byCode['ADMIN_WITHOUT_MFA']).toBe(80);
    expect(byCode['HUISSIER_WITHOUT_MFA']).toBe(80);
    expect(byCode['MULTI_ACCOUNT_SAME_IP']).toBe(50);
    expect(byCode['COLLUSION_INDICATOR']).toBe(60);
  });

  it('contient 4 seuils, tous enforcement_enabled=false et monitor_only=true', () => {
    expect(SECURITY_THRESHOLDS_SEED.length).toBe(4);
    for (const t of SECURITY_THRESHOLDS_SEED) {
      expect(t.enforcementEnabled).toBe(false);
      expect(t.monitorOnly).toBe(true);
      expect(t.enabled).toBe(true);
    }
  });

  it('seuils : plages contiguës ALLOW/TURNSTILE/MFA_STEP_UP/TEMP_BLOCK_REVIEW', () => {
    const byDec = Object.fromEntries(SECURITY_THRESHOLDS_SEED.map((t) => [t.decision, t]));
    expect(byDec['ALLOW']).toMatchObject({ minScore: 0, maxScore: 39 });
    expect(byDec['TURNSTILE']).toMatchObject({ minScore: 40, maxScore: 69 });
    expect(byDec['MFA_STEP_UP']).toMatchObject({ minScore: 70, maxScore: 89 });
    expect(byDec['TEMP_BLOCK_REVIEW']).toMatchObject({ minScore: 90, maxScore: null });
  });

  it("ne seede AUCUN TEMP_BLOCK_ENFORCED actif", () => {
    const enforced = SECURITY_THRESHOLDS_SEED.find((t) => t.decision === 'TEMP_BLOCK_ENFORCED');
    expect(enforced).toBeUndefined();
    // et aucun seuil seedé n'active l'enforcement
    expect(SECURITY_THRESHOLDS_SEED.some((t) => t.enforcementEnabled)).toBe(false);
  });

  it('feature flags : monitor + MFA-admin-monitor ON ; TOUT enforcement OFF', () => {
    const byKey = Object.fromEntries(SECURITY_FEATURE_FLAGS_SEED.map((f) => [f.key, f.enabled]));
    // Flags ON autorisés (monitoring/enrollment uniquement — jamais bloquants)
    const allowedOn = new Set([
      'security.monitor.enabled',
      // SPRINT 5-A — enrollment admin en MONITOR (bannière/metrics, non bloquant)
      'security.mfa.admin.enrollment.enabled',
      'security.mfa.admin.warning.enabled',
      'security.mfa.admin.monitor.enabled',
      // SPRINT 7.2 — Control Center lecture seule (affichage, non bloquant)
      'security.dashboard.readonly.enabled',
      'security.dashboard.metrics.enabled',
    ]);
    expect(byKey['security.monitor.enabled']).toBe(true);
    // Aucun flag hors de la liste autorisée ne doit être ON
    for (const f of SECURITY_FEATURE_FLAGS_SEED) {
      if (!allowedOn.has(f.key)) expect(f.enabled).toBe(false);
    }
    // Invariant critique : tous les flags d'ENFORCEMENT sont OFF
    for (const k of [
      'security.enforcement.enabled',
      'security.temp_block.enabled',
      'security.mfa.admin.enforcement.enabled',
      'security.mfa_stepup.enabled',
      'security.mfa.admin.required',
      'security.mfa.huissier.required',
    ]) {
      expect(byKey[k]).toBe(false);
    }
  });

  it('clés de flags uniques', () => {
    const keys = SECURITY_FEATURE_FLAGS_SEED.map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('Security Engine V1 — Conformité PII', () => {
  it('aucune colonne IP en clair (uniquement ip_hash / ip_masked / value_hash)', () => {
    // pas de colonne nommée exactement "ip" ou "ip_address" dans les nouvelles tables
    expect(allSql).not.toMatch(/\bip_address\b/i);
    expect(allSql).toContain('ip_hash');
    expect(allSql).toContain('user_agent_hash');
  });
});
