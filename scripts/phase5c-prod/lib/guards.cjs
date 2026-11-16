'use strict';
/**
 * Phase 5C-PROD orchestrator — GARDES PURES (testables). Identité AWS, cible PROD, fenêtre
 * business, seuils de sécurité (relatifs baseline), watchdog perte de supervision,
 * intégrité, redaction secrets. Aucune I/O, aucun effet de bord.
 */

/** §9 : l'identité AWS observée correspond-elle à la configuration attendue ? */
function awsIdentityGuard(expected, actual) {
  const reasons = [];
  if (String(expected.account) !== String(actual.account)) reasons.push(`account ${actual.account} != attendu ${expected.account}`);
  if (String(expected.region).toLowerCase() !== String(actual.region).toLowerCase()) reasons.push(`region ${actual.region} != attendu ${expected.region}`);
  return { pass: reasons.length === 0, reasons };
}

/** §10 : preuve de cible indépendante (env var NON suffisante seule). */
function targetGuard(env, cfg, actualResources) {
  const reasons = [];
  if (env.TARGET !== 'PROD') reasons.push('TARGET != PROD');
  if (env.MODE !== 'PHASE5C_CANARY') reasons.push('MODE != PHASE5C_CANARY');
  if (!actualResources || actualResources.ecsService !== cfg.ecsService) reasons.push('ECS service observé != config');
  if (!actualResources || actualResources.rdsIdentifier !== cfg.rdsIdentifier) reasons.push('RDS identifier observé != config');
  return { pass: reasons.length === 0, reasons };
}

/** §16 : classification de la fenêtre business (aucune PII). */
function businessWindowClassify(counts) {
  if ((counts.lotsEndingLt1h || 0) > 0) return 'HIGH_RISK';
  if ((counts.lotsEndingLt3h || 0) >= (counts.highRiskLt3hThreshold ?? 5)) return 'AMBER';
  if ((counts.lotsEndingLt6h || 0) >= (counts.amberLt6hThreshold ?? 20)) return 'AMBER';
  return 'GREEN';
}

/** §35 : conditions de KILL IMMÉDIAT (aucune tolérance). */
function immediateKill(metrics) {
  const hits = [];
  if ((metrics.pii || 0) > 0) hits.push('PII>0');
  if ((metrics.duplicates || 0) > 0) hits.push('DUPLICATES>0');
  if ((metrics.futureLeakage || 0) > 0) hits.push('FUTURE_LEAKAGE>0');
  if ((metrics.syntheticHistory || 0) > 0) hits.push('SYNTHETIC_HISTORY>0');
  if (metrics.bidFlow === 'FAIL') hits.push('BID_FLOW_FAIL');
  if (metrics.collectorDeadlock === true) hits.push('COLLECTOR_DEADLOCK');
  return { kill: hits.length > 0, hits };
}

/** §33/§34 : seuils de sécurité RELATIFS à la baseline (défauts conservateurs). */
function safetyThresholdCheck(baseline, sample, cfg) {
  const violations = [];
  const c = Object.assign({ apiLatencyFactor: 2.0, dbCpuMaxPct: 85, cycleDurationRatio: 0.5, driftMsMax: 5 * 60000, maxConsecutiveFailures: 3, connUtilMaxPct: 85 }, cfg || {});
  if (baseline.apiLatencyMs != null && sample.apiLatencyMs != null && sample.apiLatencyMs > baseline.apiLatencyMs * c.apiLatencyFactor) violations.push('API_LATENCY_REGRESSION');
  if (sample.dbCpuPct != null && sample.dbCpuPct > c.dbCpuMaxPct) violations.push('DB_CPU_SATURATION');
  if (sample.connUtilPct != null && sample.connUtilPct > c.connUtilMaxPct) violations.push('DB_CONNECTION_SATURATION');
  if (sample.cycleDurationMs != null && sample.intervalMs != null && sample.cycleDurationMs > sample.intervalMs * c.cycleDurationRatio) violations.push('CYCLE_TOO_SLOW');
  if (sample.driftMs != null && sample.driftMs > c.driftMsMax) violations.push('SCHEDULER_DRIFT_HIGH');
  if ((sample.consecutiveFailures || 0) >= c.maxConsecutiveFailures) violations.push('REPEATED_FAILURES');
  return { pass: violations.length === 0, violations };
}

/**
 * §30/§31/§66 : watchdog perte de supervision. Si le canary est ACTIF et le heartbeat
 * du runner est périmé au-delà du seuil → EMERGENCY KILL (désactiver temporal). Fail-SAFE
 * par défaut = désactiver la collecte, jamais le business (§31/§32).
 */
function shouldEmergencyKill(canaryActive, lastHeartbeatMs, nowMs, staleThresholdMs) {
  if (!canaryActive) return { kill: false, reason: 'canary inactif' };
  if (lastHeartbeatMs == null) return { kill: true, reason: 'aucun heartbeat alors que canary actif' };
  const age = nowMs - lastHeartbeatMs;
  if (age > staleThresholdMs) return { kill: true, reason: `heartbeat périmé (${Math.round(age / 1000)}s > ${Math.round(staleThresholdMs / 1000)}s)` };
  return { kill: false, reason: `heartbeat frais (${Math.round(age / 1000)}s)` };
}

/** §40 : soak certifié uniquement sur horloge RÉELLE. */
function soakComplete(soakStartedAtMs, nowMs, requiredMs) {
  const elapsed = soakStartedAtMs == null ? 0 : nowMs - soakStartedAtMs;
  return { complete: elapsed >= requiredMs, elapsedMs: Math.max(0, elapsed), requiredMs };
}

/** §11 : redaction — ne jamais laisser fuiter un secret dans les sorties/état. */
const SECRET_PATTERN = /(password|secret|token|jwt|apikey|api_key|access_key|aws_secret|authorization)/i;
function redactSecrets(obj) {
  if (obj == null || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? [] : {};
  for (const [k, v] of Object.entries(obj)) {
    if (SECRET_PATTERN.test(k)) out[k] = '***REDACTED***';
    else if (v && typeof v === 'object') out[k] = redactSecrets(v);
    else out[k] = v;
  }
  return out;
}

module.exports = { awsIdentityGuard, targetGuard, businessWindowClassify, immediateKill, safetyThresholdCheck, shouldEmergencyKill, soakComplete, redactSecrets, SECRET_PATTERN };
