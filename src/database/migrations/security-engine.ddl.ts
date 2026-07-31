/**
 * SPRINT 2 — MazadTN Security Engine V1 — Modèle de données ADDITIF.
 *
 * DDL + SEEDS idempotents pour les tables `security_*` du moteur de risk-scoring.
 * 100 % ADDITIF : nouvelles tables indépendantes, AUCUNE FK dure vers le métier,
 * AUCUNE modification destructive, AUCUN enforcement. Mode par défaut MONITOR ONLY.
 *
 * - Toutes les règles seedées sont `monitor_only = true`.
 * - Tous les seuils seedés sont `enforcement_enabled = false`.
 * - Seul le flag `security.monitor.enabled` est `true` ; tous les autres = `false`.
 * - `TEMP_BLOCK_ENFORCED` n'est PAS seedé actif (présent dans le modèle, jamais actif en V1).
 *
 * Décision d'architecture (cf. SECURITY_DB_IMPLEMENTATION.md) :
 *   les ALERTES réutilisent la table EXISTANTE `fraud_alerts` (+ `fraud_alert_events`)
 *   plutôt qu'une table `security_alerts` doublon. On l'étend de façon additive avec
 *   `risk_score` et `assigned_role`. Aucune table d'alerte dupliquée n'est créée.
 *
 * Ce module exporte les seeds sous forme de constantes typées (source unique de
 * vérité) pour permettre des tests « logique + DDL » SANS base réelle.
 */

export type SecuritySeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface SecurityRiskRuleSeed {
  code: string;
  label: string;
  description: string;
  category: string;
  scoreValue: number;
  severity: SecuritySeverity;
  enabled: boolean;
  monitorOnly: boolean;
  appliesToRoutes: string[] | null;
}

export interface SecurityThresholdSeed {
  decision: string;
  minScore: number;
  maxScore: number | null;
  enabled: boolean;
  enforcementEnabled: boolean;
  monitorOnly: boolean;
}

export interface SecurityFeatureFlagSeed {
  key: string;
  enabled: boolean;
  description: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// SEEDS — source unique de vérité (consommée par la DDL ci-dessous ET par les tests)
// ─────────────────────────────────────────────────────────────────────────────

/** 16 règles de risk scoring, toutes en monitor_only (aucun blocage). */
export const SECURITY_RISK_RULES_SEED: readonly SecurityRiskRuleSeed[] = [
  { code: 'VPN_DETECTED', label: 'VPN détecté', description: 'IP identifiée comme VPN.', category: 'IP_REPUTATION', scoreValue: 20, severity: 'MEDIUM', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'PROXY_DETECTED', label: 'Proxy détecté', description: 'IP identifiée comme proxy.', category: 'IP_REPUTATION', scoreValue: 30, severity: 'MEDIUM', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'TOR_DETECTED', label: 'TOR détecté', description: 'IP identifiée comme nœud TOR.', category: 'IP_REPUTATION', scoreValue: 70, severity: 'HIGH', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'DATACENTER_IP', label: 'IP datacenter', description: 'IP datacenter (AWS/Azure/GCP).', category: 'IP_REPUTATION', scoreValue: 25, severity: 'MEDIUM', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'UNUSUAL_COUNTRY', label: 'Pays inhabituel', description: 'Pays inhabituel pour ce compte.', category: 'GEO', scoreValue: 20, severity: 'MEDIUM', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'SUSPICIOUS_USER_AGENT', label: 'User-Agent suspect', description: 'User-Agent automatisé/suspect.', category: 'DEVICE', scoreValue: 20, severity: 'MEDIUM', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'LOGIN_FAILURES_5_10MIN', label: '5 échecs login / 10 min', description: '5 échecs de connexion en 10 minutes.', category: 'AUTH', scoreValue: 40, severity: 'HIGH', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'API_RATE_20_PER_MIN', label: '20 appels API / min', description: '20 appels/min sur une route sensible.', category: 'ABUSE', scoreValue: 30, severity: 'MEDIUM', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'NEW_ACCOUNT', label: 'Compte récent', description: 'Compte créé récemment.', category: 'ACCOUNT', scoreValue: 10, severity: 'LOW', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'EMAIL_NOT_VERIFIED', label: 'Email non vérifié', description: 'Adresse email non vérifiée.', category: 'ACCOUNT', scoreValue: 20, severity: 'MEDIUM', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'PHONE_NOT_VERIFIED', label: 'Téléphone non vérifié', description: 'Numéro de téléphone non vérifié.', category: 'ACCOUNT', scoreValue: 20, severity: 'MEDIUM', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'KYC_NOT_VALIDATED', label: 'KYC non validé', description: 'KYC non validé.', category: 'ACCOUNT', scoreValue: 30, severity: 'HIGH', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'ADMIN_WITHOUT_MFA', label: 'Admin sans MFA', description: 'Compte admin sans MFA activé.', category: 'PRIVILEGE', scoreValue: 80, severity: 'CRITICAL', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'HUISSIER_WITHOUT_MFA', label: 'Huissier sans MFA', description: 'Compte huissier sans MFA activé.', category: 'PRIVILEGE', scoreValue: 80, severity: 'CRITICAL', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'MULTI_ACCOUNT_SAME_IP', label: 'Multi-comptes même IP', description: 'Plusieurs comptes sur la même IP.', category: 'COLLUSION', scoreValue: 50, severity: 'HIGH', enabled: true, monitorOnly: true, appliesToRoutes: null },
  { code: 'COLLUSION_INDICATOR', label: 'Indice de collusion', description: 'Indice de collusion détecté.', category: 'COLLUSION', scoreValue: 60, severity: 'HIGH', enabled: true, monitorOnly: true, appliesToRoutes: null },
] as const;

/** 4 seuils de décision, tous enforcement_enabled=false (monitor only). */
export const SECURITY_THRESHOLDS_SEED: readonly SecurityThresholdSeed[] = [
  { decision: 'ALLOW', minScore: 0, maxScore: 39, enabled: true, enforcementEnabled: false, monitorOnly: true },
  { decision: 'TURNSTILE', minScore: 40, maxScore: 69, enabled: true, enforcementEnabled: false, monitorOnly: true },
  { decision: 'MFA_STEP_UP', minScore: 70, maxScore: 89, enabled: true, enforcementEnabled: false, monitorOnly: true },
  { decision: 'TEMP_BLOCK_REVIEW', minScore: 90, maxScore: null, enabled: true, enforcementEnabled: false, monitorOnly: true },
] as const;

/** Feature flags : monitor ON, tout le reste OFF. */
export const SECURITY_FEATURE_FLAGS_SEED: readonly SecurityFeatureFlagSeed[] = [
  { key: 'security.monitor.enabled', enabled: true, description: 'Observation/scoring actif (aucun blocage).' },
  { key: 'security.enforcement.enabled', enabled: false, description: 'Master switch enforcement (OFF en V1).' },
  { key: 'security.guard.enabled', enabled: false, description: 'SecurityRiskGuard global.' },
  { key: 'security.guard.auth.enabled', enabled: false, description: 'Guard sur routes auth.' },
  { key: 'security.guard.bid.enabled', enabled: false, description: 'Guard sur routes enchères.' },
  { key: 'security.guard.payment.enabled', enabled: false, description: 'Guard sur routes paiement.' },
  { key: 'security.guard.admin.enabled', enabled: false, description: 'Guard sur routes admin.' },
  { key: 'security.guard.huissier.enabled', enabled: false, description: 'Guard sur routes huissier.' },
  { key: 'security.guard.supervisor.enabled', enabled: false, description: 'Guard sur routes superviseur.' },
  { key: 'security.turnstile.enabled', enabled: false, description: 'Master switch Turnstile.' },
  { key: 'security.turnstile.login.enabled', enabled: false, description: 'Turnstile sur login.' },
  { key: 'security.turnstile.register.enabled', enabled: false, description: 'Turnstile sur register.' },
  { key: 'security.turnstile.forgot_password.enabled', enabled: false, description: 'Turnstile sur forgot-password.' },
  { key: 'security.turnstile.bid.enabled', enabled: false, description: 'Turnstile sur enchère.' },
  { key: 'security.mfa_stepup.enabled', enabled: false, description: 'MFA step-up sur risque élevé.' },
  { key: 'security.mfa.admin.required', enabled: false, description: 'MFA enforced admin (transition).' },
  { key: 'security.mfa.huissier.required', enabled: false, description: 'MFA enforced huissier (transition).' },
  { key: 'security.temp_block.enabled', enabled: false, description: 'Blocage temporaire (OFF en V1).' },
  { key: 'security.anticollusion.enabled', enabled: false, description: 'Moteur anti-collusion (monitor).' },
  { key: 'security.dashboard.admin.enabled', enabled: false, description: 'Dashboard sécurité admin.' },
  { key: 'security.dashboard.huissier.enabled', enabled: false, description: 'Dashboard sécurité huissier.' },
  { key: 'security.dashboard.supervisor.enabled', enabled: false, description: 'Dashboard sécurité superviseur.' },
  // SPRINT 5-A — MFA enrollment admin (MONITOR ONLY) : monitor/warning/enrollment ON, enforcement OFF.
  { key: 'security.mfa.admin.enrollment.enabled', enabled: true, description: 'Enrollment MFA admin (monitor — bannière setup).' },
  { key: 'security.mfa.admin.warning.enabled', enabled: true, description: 'Bannières d\'avertissement MFA admin.' },
  { key: 'security.mfa.admin.monitor.enabled', enabled: true, description: 'Monitoring/metrics MFA admin.' },
  { key: 'security.mfa.admin.enforcement.enabled', enabled: false, description: 'Enforcement MFA admin (OFF — aucun blocage).' },
  // SPRINT 7.2 — Security Control Center (lecture seule). Flags d'affichage, non bloquants.
  { key: 'security.dashboard.readonly.enabled', enabled: true, description: 'Control Center sécurité en lecture seule.' },
  { key: 'security.dashboard.metrics.enabled', enabled: true, description: 'Métriques du Control Center sécurité.' },
  // SPRINT 8 — Anti-Collusion V1 (MONITOR ONLY). OFF par défaut → moteur inerte.
  { key: 'security.collusion.enabled', enabled: false, description: 'Moteur anti-collusion (monitor, OFF par défaut).' },
] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Helpers de génération SQL (constantes de confiance — pas d'entrée utilisateur)
// ─────────────────────────────────────────────────────────────────────────────

function sqlStr(v: string | null): string {
  if (v === null || v === undefined) return 'NULL';
  return `'${String(v).replace(/'/g, "''")}'`;
}
function sqlBool(v: boolean): string {
  return v ? 'true' : 'false';
}
function sqlIntOrNull(v: number | null): string {
  return v === null || v === undefined ? 'NULL' : String(v);
}
function sqlJsonbArrayOrNull(v: string[] | null): string {
  if (!v || v.length === 0) return 'NULL';
  return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
}

function buildRulesSeedSql(): string {
  const values = SECURITY_RISK_RULES_SEED.map(
    (r) =>
      `(${sqlStr(r.code)}, ${sqlStr(r.label)}, ${sqlStr(r.description)}, ${sqlStr(r.category)}, ${r.scoreValue}, ${sqlBool(r.enabled)}, ${sqlStr(r.severity)}, ${sqlJsonbArrayOrNull(r.appliesToRoutes)}, ${sqlBool(r.monitorOnly)})`,
  ).join(',\n         ');
  return `INSERT INTO mazadtn.security_risk_rules
         (code, label, description, category, score_value, enabled, severity, applies_to_routes, monitor_only)
       VALUES
         ${values}
       ON CONFLICT (code) DO NOTHING`;
}

function buildThresholdsSeedSql(): string {
  const values = SECURITY_THRESHOLDS_SEED.map(
    (t) =>
      `(${sqlStr(t.decision)}, ${t.minScore}, ${sqlIntOrNull(t.maxScore)}, ${sqlBool(t.enabled)}, ${sqlBool(t.enforcementEnabled)}, ${sqlBool(t.monitorOnly)})`,
  ).join(',\n         ');
  return `INSERT INTO mazadtn.security_decision_thresholds
         (decision, min_score, max_score, enabled, enforcement_enabled, monitor_only)
       VALUES
         ${values}
       ON CONFLICT (decision) DO NOTHING`;
}

function buildFlagsSeedSql(): string {
  const values = SECURITY_FEATURE_FLAGS_SEED.map(
    (f) => `(${sqlStr(f.key)}, ${sqlBool(f.enabled)}, ${sqlStr(f.description)})`,
  ).join(',\n         ');
  return `INSERT INTO mazadtn.security_feature_flags (key, enabled, description)
       VALUES
         ${values}
       ON CONFLICT (key) DO NOTHING`;
}

// ─────────────────────────────────────────────────────────────────────────────
// DDL + SEEDS — liste ordonnée de {label, sql} (consommée par MigrationsService)
// ─────────────────────────────────────────────────────────────────────────────

export const SECURITY_ENGINE_STATEMENTS: ReadonlyArray<{ label: string; sql: string }> = [
  // 1. security_events
  {
    label: 'security_events table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.security_events (
       id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
       user_id         UUID,
       role            VARCHAR(40),
       ip_hash         VARCHAR(128),
       ip_masked       VARCHAR(64),
       country         VARCHAR(8),
       user_agent_hash VARCHAR(128),
       route           VARCHAR(255) NOT NULL,
       method          VARCHAR(10)  NOT NULL,
       risk_score      INTEGER      NOT NULL DEFAULT 0,
       event_type      VARCHAR(60)  NOT NULL,
       decision        VARCHAR(40)  NOT NULL,
       metadata        JSONB,
       created_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
     )`,
  },
  // Réconciliation : la table `security_events` peut PRÉEXISTER (ancien logger d'accès :
  // event_type/severity/user_role/ip_address/endpoint/http_method/status_code/message).
  // Le CREATE TABLE IF NOT EXISTS ci-dessus est alors un no-op et ne crée PAS les colonnes
  // du moteur Security V1. On les ajoute donc explicitement (nullable → l'ancien logger
  // n'est pas impacté ; ADD COLUMN IF NOT EXISTS = idempotent). Indispensable sinon les
  // INSERT du moteur (Turnstile, risk guard) échouent sur "column does not exist".
  { label: 'security_events.add role', sql: `ALTER TABLE mazadtn.security_events ADD COLUMN IF NOT EXISTS role VARCHAR(40)` },
  { label: 'security_events.add ip_hash', sql: `ALTER TABLE mazadtn.security_events ADD COLUMN IF NOT EXISTS ip_hash VARCHAR(128)` },
  { label: 'security_events.add ip_masked', sql: `ALTER TABLE mazadtn.security_events ADD COLUMN IF NOT EXISTS ip_masked VARCHAR(64)` },
  { label: 'security_events.add country', sql: `ALTER TABLE mazadtn.security_events ADD COLUMN IF NOT EXISTS country VARCHAR(8)` },
  { label: 'security_events.add user_agent_hash', sql: `ALTER TABLE mazadtn.security_events ADD COLUMN IF NOT EXISTS user_agent_hash VARCHAR(128)` },
  { label: 'security_events.add route', sql: `ALTER TABLE mazadtn.security_events ADD COLUMN IF NOT EXISTS route VARCHAR(255)` },
  { label: 'security_events.add method', sql: `ALTER TABLE mazadtn.security_events ADD COLUMN IF NOT EXISTS method VARCHAR(10)` },
  { label: 'security_events.add decision', sql: `ALTER TABLE mazadtn.security_events ADD COLUMN IF NOT EXISTS decision VARCHAR(40)` },
  // Si la table préexistait avec une colonne `severity NOT NULL` sans défaut (ancien logger),
  // les INSERT du moteur V1 (qui ne renseignent pas `severity`) échouaient. On pose un défaut
  // pour ces INSERT ; l'ancien logger continue de renseigner `severity` explicitement.
  // Gardé pour ne rien faire sur un env neuf où la colonne `severity` n'existe pas.
  {
    label: 'security_events.severity default',
    sql: `DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema='mazadtn' AND table_name='security_events' AND column_name='severity') THEN
              ALTER TABLE mazadtn.security_events ALTER COLUMN severity SET DEFAULT 'info';
            END IF;
          END $$;`,
  },
  { label: 'idx_security_events_created_at', sql: `CREATE INDEX IF NOT EXISTS idx_security_events_created_at ON mazadtn.security_events(created_at)` },
  { label: 'idx_security_events_user', sql: `CREATE INDEX IF NOT EXISTS idx_security_events_user ON mazadtn.security_events(user_id)` },
  { label: 'idx_security_events_type', sql: `CREATE INDEX IF NOT EXISTS idx_security_events_type ON mazadtn.security_events(event_type)` },
  { label: 'idx_security_events_decision', sql: `CREATE INDEX IF NOT EXISTS idx_security_events_decision ON mazadtn.security_events(decision)` },
  { label: 'idx_security_events_route', sql: `CREATE INDEX IF NOT EXISTS idx_security_events_route ON mazadtn.security_events(route)` },
  { label: 'idx_security_events_risk_score', sql: `CREATE INDEX IF NOT EXISTS idx_security_events_risk_score ON mazadtn.security_events(risk_score)` },

  // 2. ip_reputation_cache
  {
    label: 'ip_reputation_cache table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.ip_reputation_cache (
       id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
       ip_hash       VARCHAR(128) NOT NULL,
       ip_masked     VARCHAR(64),
       country       VARCHAR(8),
       is_vpn        BOOLEAN      NOT NULL DEFAULT false,
       is_proxy      BOOLEAN      NOT NULL DEFAULT false,
       is_tor        BOOLEAN      NOT NULL DEFAULT false,
       is_datacenter BOOLEAN      NOT NULL DEFAULT false,
       provider      VARCHAR(60),
       risk_score    INTEGER      NOT NULL DEFAULT 0,
       checked_at    TIMESTAMPTZ  NOT NULL,
       expires_at    TIMESTAMPTZ  NOT NULL,
       metadata      JSONB,
       created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
     )`,
  },
  { label: 'idx_ip_reputation_cache_hash', sql: `CREATE INDEX IF NOT EXISTS idx_ip_reputation_cache_hash ON mazadtn.ip_reputation_cache(ip_hash)` },
  { label: 'idx_ip_reputation_cache_expires', sql: `CREATE INDEX IF NOT EXISTS idx_ip_reputation_cache_expires ON mazadtn.ip_reputation_cache(expires_at)` },
  { label: 'idx_ip_reputation_cache_checked', sql: `CREATE INDEX IF NOT EXISTS idx_ip_reputation_cache_checked ON mazadtn.ip_reputation_cache(checked_at)` },

  // 3. security_decisions
  {
    label: 'security_decisions table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.security_decisions (
       id                  UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
       user_id             UUID,
       ip_hash             VARCHAR(128),
       route               VARCHAR(255),
       method              VARCHAR(10),
       risk_score          INTEGER      NOT NULL,
       decision            VARCHAR(40)  NOT NULL,
       reason              TEXT,
       triggered_rules     JSONB,
       enforcement_enabled BOOLEAN      NOT NULL DEFAULT false,
       monitor_only        BOOLEAN      NOT NULL DEFAULT true,
       created_at          TIMESTAMPTZ  NOT NULL DEFAULT now()
     )`,
  },
  { label: 'idx_security_decisions_user', sql: `CREATE INDEX IF NOT EXISTS idx_security_decisions_user ON mazadtn.security_decisions(user_id)` },
  { label: 'idx_security_decisions_decision', sql: `CREATE INDEX IF NOT EXISTS idx_security_decisions_decision ON mazadtn.security_decisions(decision)` },
  { label: 'idx_security_decisions_risk_score', sql: `CREATE INDEX IF NOT EXISTS idx_security_decisions_risk_score ON mazadtn.security_decisions(risk_score)` },
  { label: 'idx_security_decisions_created_at', sql: `CREATE INDEX IF NOT EXISTS idx_security_decisions_created_at ON mazadtn.security_decisions(created_at)` },

  // 4. blocked_security_subjects
  {
    label: 'blocked_security_subjects table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.blocked_security_subjects (
       id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
       type         VARCHAR(20)  NOT NULL,
       value_hash   VARCHAR(128) NOT NULL,
       value_masked VARCHAR(128),
       reason       TEXT         NOT NULL,
       active       BOOLEAN      NOT NULL DEFAULT true,
       expires_at   TIMESTAMPTZ,
       created_by   UUID,
       created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
       updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
     )`,
  },
  { label: 'idx_blocked_subjects_type_value', sql: `CREATE INDEX IF NOT EXISTS idx_blocked_subjects_type_value ON mazadtn.blocked_security_subjects(type, value_hash)` },
  { label: 'idx_blocked_subjects_active', sql: `CREATE INDEX IF NOT EXISTS idx_blocked_subjects_active ON mazadtn.blocked_security_subjects(active)` },
  { label: 'idx_blocked_subjects_expires', sql: `CREATE INDEX IF NOT EXISTS idx_blocked_subjects_expires ON mazadtn.blocked_security_subjects(expires_at)` },

  // 5. security_whitelist
  {
    label: 'security_whitelist table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.security_whitelist (
       id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
       type         VARCHAR(20)  NOT NULL,
       value_hash   VARCHAR(128) NOT NULL,
       value_masked VARCHAR(128),
       reason       TEXT         NOT NULL,
       active       BOOLEAN      NOT NULL DEFAULT true,
       expires_at   TIMESTAMPTZ,
       created_by   UUID,
       created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
       updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
     )`,
  },
  { label: 'idx_security_whitelist_type_value', sql: `CREATE INDEX IF NOT EXISTS idx_security_whitelist_type_value ON mazadtn.security_whitelist(type, value_hash)` },
  { label: 'idx_security_whitelist_active', sql: `CREATE INDEX IF NOT EXISTS idx_security_whitelist_active ON mazadtn.security_whitelist(active)` },
  { label: 'idx_security_whitelist_expires', sql: `CREATE INDEX IF NOT EXISTS idx_security_whitelist_expires ON mazadtn.security_whitelist(expires_at)` },

  // 6. security_risk_rules (code UNIQUE inline)
  {
    label: 'security_risk_rules table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.security_risk_rules (
       id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
       code              VARCHAR(80)  NOT NULL UNIQUE,
       label             VARCHAR(160) NOT NULL,
       description       TEXT,
       category          VARCHAR(40)  NOT NULL,
       score_value       INTEGER      NOT NULL,
       enabled           BOOLEAN      NOT NULL DEFAULT true,
       severity          VARCHAR(20)  NOT NULL,
       applies_to_routes JSONB,
       monitor_only      BOOLEAN      NOT NULL DEFAULT true,
       created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
       updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now()
     )`,
  },
  { label: 'idx_security_risk_rules_category', sql: `CREATE INDEX IF NOT EXISTS idx_security_risk_rules_category ON mazadtn.security_risk_rules(category)` },
  { label: 'idx_security_risk_rules_enabled', sql: `CREATE INDEX IF NOT EXISTS idx_security_risk_rules_enabled ON mazadtn.security_risk_rules(enabled)` },
  { label: 'idx_security_risk_rules_severity', sql: `CREATE INDEX IF NOT EXISTS idx_security_risk_rules_severity ON mazadtn.security_risk_rules(severity)` },

  // 7. security_decision_thresholds (UNIQUE sur decision pour ON CONFLICT + 1 ligne/décision)
  {
    label: 'security_decision_thresholds table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.security_decision_thresholds (
       id                  UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
       decision            VARCHAR(40)  NOT NULL,
       min_score           INTEGER      NOT NULL,
       max_score           INTEGER,
       enabled             BOOLEAN      NOT NULL DEFAULT true,
       enforcement_enabled BOOLEAN      NOT NULL DEFAULT false,
       monitor_only        BOOLEAN      NOT NULL DEFAULT true,
       created_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
       updated_at          TIMESTAMPTZ  NOT NULL DEFAULT now()
     )`,
  },
  { label: 'uq_security_decision_thresholds_decision', sql: `CREATE UNIQUE INDEX IF NOT EXISTS uq_security_decision_thresholds_decision ON mazadtn.security_decision_thresholds(decision)` },
  { label: 'idx_security_decision_thresholds_enabled', sql: `CREATE INDEX IF NOT EXISTS idx_security_decision_thresholds_enabled ON mazadtn.security_decision_thresholds(enabled)` },

  // 8. security_feature_flags (key UNIQUE inline)
  {
    label: 'security_feature_flags table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.security_feature_flags (
       id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
       key         VARCHAR(120) NOT NULL UNIQUE,
       enabled     BOOLEAN      NOT NULL DEFAULT false,
       description TEXT,
       created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
       updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
     )`,
  },
  { label: 'idx_security_feature_flags_enabled', sql: `CREATE INDEX IF NOT EXISTS idx_security_feature_flags_enabled ON mazadtn.security_feature_flags(enabled)` },

  // 9. security_audit_actions
  {
    label: 'security_audit_actions table',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.security_audit_actions (
       id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
       actor_user_id UUID,
       actor_role    VARCHAR(40),
       action        VARCHAR(80)  NOT NULL,
       target_type   VARCHAR(60),
       target_id     VARCHAR(120),
       reason        TEXT,
       metadata      JSONB,
       created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
     )`,
  },
  { label: 'idx_security_audit_actions_actor', sql: `CREATE INDEX IF NOT EXISTS idx_security_audit_actions_actor ON mazadtn.security_audit_actions(actor_user_id)` },
  { label: 'idx_security_audit_actions_role', sql: `CREATE INDEX IF NOT EXISTS idx_security_audit_actions_role ON mazadtn.security_audit_actions(actor_role)` },
  { label: 'idx_security_audit_actions_action', sql: `CREATE INDEX IF NOT EXISTS idx_security_audit_actions_action ON mazadtn.security_audit_actions(action)` },
  { label: 'idx_security_audit_actions_target', sql: `CREATE INDEX IF NOT EXISTS idx_security_audit_actions_target ON mazadtn.security_audit_actions(target_type)` },
  { label: 'idx_security_audit_actions_created_at', sql: `CREATE INDEX IF NOT EXISTS idx_security_audit_actions_created_at ON mazadtn.security_audit_actions(created_at)` },

  // 10. ALERTES — réutilisation de fraud_alerts (PAS de security_alerts doublon).
  // Extension ADDITIVE & idempotente : risk_score + assigned_role.
  {
    label: 'fraud_alerts security columns (risk_score, assigned_role)',
    sql: `ALTER TABLE mazadtn.fraud_alerts
       ADD COLUMN IF NOT EXISTS risk_score    INTEGER     NOT NULL DEFAULT 0,
       ADD COLUMN IF NOT EXISTS assigned_role VARCHAR(40)`,
  },

  // ── SEEDS (idempotents, ON CONFLICT DO NOTHING : ne réécrit jamais une config admin) ──
  { label: 'seed security_risk_rules (monitor_only)', sql: buildRulesSeedSql() },
  { label: 'seed security_decision_thresholds (enforcement OFF)', sql: buildThresholdsSeedSql() },
  { label: 'seed security_feature_flags (monitor ON, reste OFF)', sql: buildFlagsSeedSql() },
];
