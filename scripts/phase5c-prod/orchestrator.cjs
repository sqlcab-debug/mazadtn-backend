#!/usr/bin/env node
'use strict';
/**
 * PHASE 5C-PROD — orchestrateur opérateur persistant & résumable.
 * SÉCURITÉ : par défaut DRY-RUN. Aucune mutation PROD sans --environment prod --execute
 * + confirmation exacte + PHASE5C_ALLOW_EXECUTE=1 (le driver réel refuse dans ce sprint).
 * Ne peut JAMAIS activer ML / event-driven / backfill (flag-driver). Fail-safe : perte de
 * supervision ⇒ désactivation temporelle (jamais le business).
 */
const fs = require('fs');
const path = require('path');
const sm = require('./lib/state-machine.cjs');
const guards = require('./lib/guards.cjs');
const { DryRunFlagDriver, RealFlagDriver, FLAGS } = require('./lib/flag-driver.cjs');
const { DryRunAwsDriver } = require('./lib/aws-driver.cjs');
const factory = require('./lib/driver-factory.cjs');
const cred = require('./lib/credential-provider.cjs');

const CONFIRM_TOKEN = 'MAZADTN-PHASE5C-PROD';

function parseArgs(argv) {
  const a = { mode: 'dry-run', config: null, environment: 'dev', confirm: null, simulate: null, runId: null, evidenceRoot: null, execute: false };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '--dry-run') a.mode = 'dry-run';
    else if (t === '--execute') { a.execute = true; a.mode = 'execute'; }
    else if (t === '--status') a.mode = 'status';
    else if (t === '--emergency-stop') a.mode = 'emergency-stop';
    else if (t === '--resume') a.mode = 'resume';
    else if (t === '--finalize') a.mode = 'finalize';
    else if (t === '--watchdog') a.mode = 'watchdog';
    else if (t === '--config') a.config = argv[++i];
    else if (t === '--environment') a.environment = argv[++i];
    else if (t === '--confirm') a.confirm = argv[++i];
    else if (t === '--simulate') a.simulate = argv[++i];
    else if (t === '--run-id') a.runId = argv[++i];
    else if (t === '--evidence-root') a.evidenceRoot = argv[++i];
  }
  return a;
}

function loadConfig(p) {
  const def = {
    awsAccount: '814383264208', region: 'eu-west-3', ecsCluster: 'mazadtn-prod',
    ecsService: 'mazadtn-prod-backend', rdsIdentifier: 'mazadtn-prod-postgres',
    schedulerIntervalMs: 30 * 60000, heartbeatTimeoutMs: 15 * 60000, metricPollMs: 5 * 60000,
    soakRequiredMs: 6 * 3600000, safety: {},
  };
  if (!p) return def;
  try { return Object.assign(def, JSON.parse(fs.readFileSync(p, 'utf8'))); } catch (e) { throw new Error(`config illisible: ${e.message}`); }
}

function evidenceDir(a) {
  const root = a.evidenceRoot || path.join(__dirname, '..', '..', 'reports', 'phase5c-prod');
  const runId = a.runId || `run-${Date.now()}`;
  const dir = path.join(root, runId);
  fs.mkdirSync(dir, { recursive: true });
  return { root, runId, dir };
}
const lockPath = (root) => path.join(root, '.lock');

function log(dir, msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  try { fs.appendFileSync(path.join(dir, 'execution.log'), line + '\n'); } catch { /* fail-open */ }
  console.log(line);
}
function writeState(dir, state) {
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(guards.redactSecrets(state), null, 2));
}
function readState(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); } catch { return null; }
}

// ── Lock : un seul runner (§59/§69) ──
function acquireLock(root, runId) {
  fs.mkdirSync(root, { recursive: true });
  const lp = lockPath(root);
  if (fs.existsSync(lp)) {
    let owner = {}; try { owner = JSON.parse(fs.readFileSync(lp, 'utf8')); } catch { /* */ }
    if (owner.runId && owner.runId !== runId) throw new Error(`LOCK: un runner Phase 5C est déjà actif (runId=${owner.runId}, pid=${owner.pid}). Second runner refusé.`);
  }
  fs.writeFileSync(lp, JSON.stringify({ runId, pid: process.pid, at: new Date().toISOString() }));
}
function releaseLock(root, runId) {
  const lp = lockPath(root);
  try { const o = JSON.parse(fs.readFileSync(lp, 'utf8')); if (o.runId === runId) fs.unlinkSync(lp); } catch { /* */ }
}

// ── Kill-switch idempotent (§37/§38) ──
async function killSwitch(driver, dir, state, reason) {
  try {
    await driver.killSwitch();
    state.collectorState = 'OFF'; state.schedulerState = 'OFF';
    state.killSwitchState = { at: new Date().toISOString(), reason };
    writeState(dir, state);
    log(dir, `KILL-SWITCH: collector OFF + scheduler OFF (${reason})`);
    const flags = await driver.getFlags();
    const verified = flags[FLAGS.COLLECTOR] === false && flags[FLAGS.SCHEDULER] === false;
    log(dir, `KILL-SWITCH vérifié: ${verified ? 'OFF confirmé' : 'ÉCHEC VÉRIF'}`);
    return verified;
  } catch (e) { log(dir, `KILL-SWITCH échec: ${e.message}`); return false; }
}

/**
 * State machine UNIFIÉE. `drivers.flags`/`drivers.aws` sont injectés (Dry en dry-run/tests,
 * Real en execute). `drivers.real` = mutations réelles. `drivers.hooks` fournissent
 * build/deploy/DDL/manual-capture/cycle (opérateur en réel ; simulés en dry). `drivers.now`
 * = horloge injectable (tests). AUCUNE fabrication : real mode utilise Date.now réel pour le soak.
 */
async function runStateMachine(a, cfg, ctx, drivers = {}) {
  const { dir, runId } = ctx;
  const flags = drivers.flags || new DryRunFlagDriver();
  const aws = drivers.aws || new DryRunAwsDriver({ cfg });
  const real = !!drivers.real;
  const now = drivers.now || (() => Date.now());
  const hooks = drivers.hooks || {};
  const credProvider = drivers.credentialProvider || new cred.StaticEnvCredentialProvider(cfg.flagBackend && cfg.flagBackend.tokenEnvVar);
  const requiredHorizonMs = cfg.requiredControlHorizonMs || 11 * 3600000;
  const okHook = async (name, dryVal) => (typeof hooks[name] === 'function' ? await hooks[name]({ cfg, aws, flags }) : (real ? { __missing: true } : dryVal));

  const state = readState(dir) || {
    runId, startedAt: new Date().toISOString(), mode: real ? 'REAL' : 'DRY_RUN', currentPhase: 'PREFLIGHT',
    region: cfg.region, ecsCluster: cfg.ecsCluster, ecsService: cfg.ecsService,
    collectorState: 'OFF', schedulerState: 'OFF', gates: {}, soakStartedAt: null, lastHeartbeatAt: null,
  };
  log(dir, `=== ${real ? 'REAL' : 'DRY-RUN'} Phase 5C-PROD (runId=${runId})${real ? '' : ' — AUCUNE mutation PROD'} ===`);
  const evid = (name, obj) => { try { fs.writeFileSync(path.join(dir, name), JSON.stringify(guards.redactSecrets(obj), null, 2)); } catch { /* */ } };
  const env = { TARGET: process.env.PHASE5C_TARGET || 'PROD', MODE: process.env.PHASE5C_MODE || 'PHASE5C_CANARY' };

  for (let phase = state.currentPhase; phase && phase !== 'COMPLETE'; phase = sm.nextPhase(phase)) {
    state.currentPhase = phase;
    if (sm.requiresApproval(phase)) log(dir, `ACK requis${real ? '' : ' (dry-run auto-ACK)'} avant ${phase}`);
    let pass = true; let hold = false; const notes = [];
    if (a.simulate && a.simulate.toUpperCase() === phase) {
      log(dir, `SIMULATE fault @ ${phase} → ROLLED_BACK`);
      state.currentPhase = 'ROLLED_BACK'; writeState(dir, state); return { state, flags, verdict: 'ROLLED_BACK' };
    }
    switch (phase) {
      case 'AWS_IDENTITY': {
        const id = await aws.callerIdentity();
        const g = guards.awsIdentityGuard({ account: cfg.awsAccount, region: cfg.region }, { account: id.account, region: id.region });
        pass = g.pass && id.ok; notes.push(...g.reasons); if (!id.ok) notes.push('STS caller-identity KO');
        evid('aws-identity.json', { account: id.account, arn: id.arn, region: id.region, simulated: id.simulated || false }); break;
      }
      case 'PROD_BASELINE': {
        const svc = await aws.describeService(); const rds = await aws.describeRds();
        pass = svc.ok && rds.ok; evid('baseline.json', { svc, rds }); break;
      }
      case 'BACKUP': {
        const rds = await aws.describeRds();
        pass = rds.ok && (rds.backupRetentionPeriod > 0 || (await aws.describeSnapshots()).ok);
        notes.push(real ? 'restore capability vérifiée (READ) ; snapshot manuel = étape opérateur (MUTATION)' : 'dry: backup simulé');
        evid('backup.json', { restoreCapability: pass, backupRetentionPeriod: rds.backupRetentionPeriod, latestRestorableTime: rds.latestRestorableTime }); break;
      }
      case 'BUILD': case 'ECR': {
        const h = await okHook('build', { ok: true });
        if (h && h.__missing) { hold = true; notes.push('BUILD/ECR requiert le hook/runbook opérateur (deploy-backend.sh) — HOLD'); }
        break;
      }
      case 'ECS_DEPLOY_FLAGS_OFF': {
        const dep = await okHook('deploy', { ok: true });
        if (dep && dep.__missing) { hold = true; notes.push('ECS deploy requiert le runbook opérateur — HOLD'); break; }
        const tg = guards.targetGuard(env, cfg, { ecsService: cfg.ecsService, rdsIdentifier: cfg.rdsIdentifier }); pass = tg.pass; notes.push(...tg.reasons);
        // Vérif initiale des flags via GET réel (UNKNOWN ≠ OFF, §7)
        const f = await flags.getFlags();
        if (f == null) { hold = true; notes.push('flags UNKNOWN (GET impossible) → HOLD'); break; }
        const mustOff = [FLAGS.COLLECTOR, FLAGS.SCHEDULER, FLAGS.EVENT, FLAGS.BACKFILL, FLAGS.ML];
        for (const k of mustOff) { if (f[k] === true) { pass = false; notes.push(`${k} = ON (attendu OFF) → STOP`); } if (!(k in f)) { hold = true; notes.push(`${k} UNKNOWN → HOLD`); } }
        evid('deployment.json', { targetGuard: tg.pass, initialFlags: f }); break;
      }
      case 'DDL_VERIFY': { const h = await okHook('ddl', { ok: true }); if (h && h.__missing) { hold = true; notes.push('DDL verify requiert hook opérateur — HOLD'); } break; }
      case 'MANUAL_CAPTURE': {
        const m = await okHook('manualCapture', { eligible: 3, processed: 3, created: 3, failures: 0, duplicates: 0, pii: 0, futureLeakage: 0, syntheticHistory: 0, quality: { COMPLETE: 3 } });
        if (m && m.__missing) { hold = true; notes.push('manual capture requiert hook opérateur — HOLD'); break; }
        evid('manual-capture.json', m); state._capture = m; break;
      }
      case 'MANUAL_GATE': {
        const m = state._capture || { pii: 0, duplicates: 0, futureLeakage: 0, syntheticHistory: 0, bidFlow: 'PASS' };
        const ik = guards.immediateKill(m); pass = !ik.kill; if (ik.kill) notes.push(...ik.hits); break;
      }
      case 'COLLECTOR_ENABLE': await flags.setFlag(FLAGS.COLLECTOR, true); state.collectorState = 'ON'; break;
      case 'SCHEDULER_ENABLE': {
        if (real) { // §29 : porte credential (fail-closed) uniquement en exécution réelle
          const cs = credProvider.getState(now());
          const gate = cred.canStartCanary(cs, requiredHorizonMs, true);
          if (!gate.allow) { hold = true; notes.push(`BLOCK_SCHEDULER_ACTIVATION: ${gate.reason}`); break; }
        }
        await flags.setFlag(FLAGS.SCHEDULER, true); state.schedulerState = 'ON'; state.soakStartedAt = now(); break;
      }
      case 'CYCLE_1': case 'CYCLE_2': case 'CYCLE_3': case 'POST_REENABLE_CYCLE': {
        const cyc = await okHook('cycle', { duration: 1000, lots: 3, created: 3, failures: 0, duplicates: 0, pii: 0, futureLeakage: 0, syntheticHistory: 0 });
        if (cyc && cyc.__missing) { hold = true; notes.push('cycle observer requiert hook opérateur — HOLD'); break; }
        const ik = guards.immediateKill(cyc); pass = !ik.kill; if (ik.kill) notes.push(...ik.hits);
        try { fs.appendFileSync(path.join(dir, 'cycles.jsonl'), JSON.stringify(guards.redactSecrets({ phase, ...cyc })) + '\n'); } catch { /* */ }
        break;
      }
      case 'SOAK': {
        if (!real) { notes.push(`SOAK: logique validée (dry-run) ; réel requis ≥ ${Math.round(cfg.soakRequiredMs / 3600000)}h horloge réelle`); break; }
        const s = guards.soakComplete(state.soakStartedAt, now(), cfg.soakRequiredMs);
        evid('soak.json', { soakStartedAt: state.soakStartedAt, requiredMs: cfg.soakRequiredMs, elapsedMs: s.elapsedMs, complete: s.complete });
        if (!s.complete) {
          notes.push(`SOAK réel en cours : ${Math.round(s.elapsedMs / 60000)}min / requis ${Math.round(cfg.soakRequiredMs / 60000)}min`);
          state.gates[phase] = 'IN_PROGRESS'; state.lastHeartbeatAt = now(); writeState(dir, state);
          log(dir, `SOAK IN PROGRESS (real clock) — ne PAS conclure PASS`);
          return { state, flags, verdict: 'SOAK_IN_PROGRESS' };
        }
        notes.push(`SOAK ≥ requis (${Math.round(s.elapsedMs / 60000)}min)`); break;
      }
      case 'KILL_SWITCH_TEST': { const ok = await killSwitch(flags, dir, state, 'kill-switch certification'); pass = ok; break; }
      case 'REENABLE': {
        const cs = credProvider.getState(now());
        if (cs.state !== 'VALID' && real) { hold = true; notes.push(`REENABLE bloqué: credential ${cs.state}`); break; }
        await flags.setFlag(FLAGS.COLLECTOR, true); await flags.setFlag(FLAGS.SCHEDULER, true); state.collectorState = 'ON'; state.schedulerState = 'ON'; break;
      }
      default: break;
    }
    state.gates[phase] = hold ? 'HOLD' : (pass ? 'PASS' : 'FAIL');
    state.lastHeartbeatAt = now();
    const cs = credProvider.getState(now());
    state.credentialState = cs.state; state.credentialExpiresAt = cs.expiresAt;
    writeState(dir, state);
    log(dir, `${phase}: ${state.gates[phase]}${notes.length ? ' — ' + notes.join('; ') : ''}`);
    if (hold) { state.currentPhase = 'STOPPED'; writeState(dir, state); return { state, flags, verdict: 'HOLD' }; }
    if (!pass) { state.currentPhase = 'STOPPED'; writeState(dir, state); return { state, flags, verdict: 'STOPPED' }; }
  }
  state.currentPhase = 'COMPLETE'; writeState(dir, state);
  fs.writeFileSync(path.join(dir, 'final-report.md'),
    `# Phase 5C-PROD ${real ? 'LIVE' : 'DRY-RUN'} — ${runId}\n\n` +
    (real ? 'Exécution réelle sous supervision opérateur.\n' : 'DRY-RUN : aucune mutation PROD. SOAK réel/mutations AWS uniquement via --execute supervisé.\n') +
    `\nGates: ${JSON.stringify(state.gates, null, 2)}\n`);
  log(dir, `${real ? 'LIVE' : 'DRY-RUN'} COMPLETE`);
  return { state, flags, verdict: real ? 'LIVE_COMPLETE' : 'DRY_RUN_COMPLETE' };
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const cfg = loadConfig(a.config);
  const ctx = evidenceDir(a);

  // Handlers signaux : shutdown sûr (§57/§67)
  let activeState = null; let activeDriver = null;
  const safeShutdown = async (sig) => {
    log(ctx.dir, `SIGNAL ${sig} reçu`);
    if (activeState && sm.isCanaryActive(activeState.currentPhase) && activeDriver) {
      await killSwitch(activeDriver, ctx.dir, activeState, `safe shutdown on ${sig}`);
    }
    releaseLock(ctx.root, ctx.runId);
    process.exit(130);
  };
  process.on('SIGINT', () => safeShutdown('SIGINT'));
  process.on('SIGTERM', () => safeShutdown('SIGTERM'));

  if (a.mode === 'execute') {
    // GATE d'autorisation FAIL-CLOSED (§8/§25). Sans ces conditions → refus, 0 mutation.
    const tokenVar = (cfg.flagBackend && cfg.flagBackend.tokenEnvVar) || 'PHASE5C_ADMIN_TOKEN';
    const reasons = [];
    if (a.environment !== 'prod') reasons.push('--environment prod requis');
    if (a.confirm !== CONFIRM_TOKEN) reasons.push(`--confirm ${CONFIRM_TOKEN} requis`);
    if (process.env.PHASE5C_ALLOW_EXECUTE !== '1') reasons.push('PHASE5C_ALLOW_EXECUTE=1 requis');
    if (!process.env[tokenVar]) reasons.push(`credential opérateur (${tokenVar}) requis`);
    if (reasons.length) { console.error('REFUS execute (fail-closed): ' + reasons.join('; ') + '. Aucune mutation PROD.'); process.exit(2); }
    // Autorisé → drivers RÉELS. L'opérateur supervise le long run (soak réel).
    acquireLock(ctx.root, ctx.runId);
    try {
      const flags = factory.selectFlagDriver(true, cfg, { tokenProvider: () => process.env[tokenVar] });
      const aws = factory.selectAwsDriver(true, cfg);
      const drivers = { flags, aws, real: true, credentialProvider: new cred.StaticEnvCredentialProvider(tokenVar) };
      activeDriver = flags; activeState = { currentPhase: 'PREFLIGHT' };
      const r = await runStateMachine(a, cfg, ctx, drivers);
      activeState = r.state;
      console.log(`VERDICT: ${r.verdict}`);
    } finally { releaseLock(ctx.root, ctx.runId); }
    return;
  }

  if (a.mode === 'status') {
    const st = readState(ctx.dir);
    const cs = new cred.StaticEnvCredentialProvider(cfg.flagBackend && cfg.flagBackend.tokenEnvVar).getState(Date.now());
    // JAMAIS de token : uniquement état/expiration/durée restante.
    const credential = { state: cs.state, mfaMutationCapability: cs.state === 'VALID' ? 'ASSUME_READY_VERIFY_LIVE' : 'UNKNOWN', expiresAt: cs.expiresAt, remainingSeconds: cs.remainingSeconds };
    console.log(JSON.stringify({ runId: ctx.runId, credential, state: st ? guards.redactSecrets(st) : null }, null, 2));
    return;
  }

  if (a.mode === 'emergency-stop') {
    acquireLock(ctx.root, ctx.runId);
    // RÉEL si environnement prod + autorisation explicite (§9). Sinon Dry (tests/local).
    const realMode = factory.realControlRequested(a);
    const tokenVar = (cfg.flagBackend && cfg.flagBackend.tokenEnvVar) || 'PHASE5C_ADMIN_TOKEN';
    const driver = factory.selectFlagDriver(realMode, cfg, {
      tokenProvider: () => process.env[tokenVar],
      dryFlags: new DryRunFlagDriver({ [FLAGS.COLLECTOR]: true, [FLAGS.SCHEDULER]: true }),
    });
    const st = readState(ctx.dir) || { runId: ctx.runId, currentPhase: 'SOAK' };
    const ok = await killSwitch(driver, ctx.dir, st, `operator --emergency-stop (${realMode ? 'REAL' : 'dry'})`);
    releaseLock(ctx.root, ctx.runId);
    if (!ok) { console.error('EMERGENCY-STOP: confirmation OFF impossible → CRITICAL/UNKNOWN'); process.exit(3); }
    return;
  }

  if (a.mode === 'watchdog') {
    // Perte de supervision (§30/§66) : kill si canary actif ET (heartbeat périmé OU
    // credential expirant/invalide → shutdown proactif AVANT perte de contrôle, §20/§46).
    const st = readState(ctx.dir);
    const canaryActive = st ? sm.isCanaryActive(st.currentPhase) : false;
    const hb = guards.shouldEmergencyKill(canaryActive, st && st.lastHeartbeatAt, Date.now(), cfg.heartbeatTimeoutMs);
    const cs = new cred.StaticEnvCredentialProvider(cfg.flagBackend && cfg.flagBackend.tokenEnvVar).getState(Date.now());
    const proactive = cred.shouldProactiveShutdown(canaryActive, cs, false);
    const decision = { kill: hb.kill || proactive.shutdown, reason: hb.kill ? hb.reason : proactive.reason, credentialState: cs.state };
    log(ctx.dir, `WATCHDOG: ${JSON.stringify(decision)}`);
    if (decision.kill) {
      // RÉEL si canary PROD (environnement prod + autorisation) — jamais DryRun pour sécuriser un vrai canary.
      const realMode = factory.realControlRequested(a);
      const tokenVar = (cfg.flagBackend && cfg.flagBackend.tokenEnvVar) || 'PHASE5C_ADMIN_TOKEN';
      const driver = factory.selectFlagDriver(realMode, cfg, {
        tokenProvider: () => process.env[tokenVar],
        dryFlags: new DryRunFlagDriver({ [FLAGS.COLLECTOR]: true, [FLAGS.SCHEDULER]: true }),
      });
      const ok = await killSwitch(driver, ctx.dir, st || { currentPhase: 'EMERGENCY_KILL' }, `watchdog: ${decision.reason}`);
      if (st) { st.currentPhase = 'EMERGENCY_KILL'; writeState(ctx.dir, st); }
      if (!ok) { console.error('WATCHDOG kill non confirmé → CRITICAL'); process.exit(3); }
    }
    return;
  }

  // dry-run / resume
  acquireLock(ctx.root, ctx.runId);
  try {
    if (a.mode === 'resume') {
      const st = readState(ctx.dir);
      if (!st) { console.error('RESUME: aucun état existant.'); process.exit(2); }
      // Crash recovery (§58) : si canary actif mais supervision non prouvée → sécuriser d'abord.
      log(ctx.dir, `RESUME depuis phase=${st.currentPhase} (ne rejoue pas deploy/DDL/capture)`);
    }
    const drivers = { flags: new DryRunFlagDriver(), aws: new DryRunAwsDriver({ cfg }), real: false };
    activeDriver = drivers.flags;
    const r = await runStateMachine(a, cfg, ctx, drivers);
    activeState = r.state;
    console.log(`VERDICT: ${r.verdict}`);
  } finally {
    releaseLock(ctx.root, ctx.runId);
  }
}

if (require.main === module) main().catch((e) => { console.error('ORCHESTRATOR_FAIL:', e.message); process.exit(1); });
module.exports = { parseArgs, loadConfig, killSwitch, runStateMachine, factory };
