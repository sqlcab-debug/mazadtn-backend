'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sm = require('../lib/state-machine.cjs');
const guards = require('../lib/guards.cjs');
const fd = require('../lib/flag-driver.cjs');
const orch = require('../orchestrator.cjs');

const ORCH = path.join(__dirname, '..', 'orchestrator.cjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'p5c-'));
function runOrch(args, opts = {}) {
  try { return { code: 0, out: execFileSync('node', [ORCH, ...args], { encoding: 'utf8', env: { ...process.env, ...(opts.env || {}) } }) }; }
  catch (e) { return { code: e.status || 1, out: (e.stdout || '') + (e.stderr || '') }; }
}
const readState = (root, runId) => JSON.parse(fs.readFileSync(path.join(root, runId, 'state.json'), 'utf8'));

// ── State machine (§12/§13) ──
test('state machine : aucun saut d\'étape', () => {
  assert.equal(sm.canTransition('PREFLIGHT', 'AWS_IDENTITY'), true);
  assert.equal(sm.canTransition('PREFLIGHT', 'SOAK'), false);       // saut interdit
  assert.equal(sm.canTransition('MANUAL_GATE', 'SCHEDULER_ENABLE'), false); // COLLECTOR_ENABLE au milieu
  assert.equal(sm.canTransition('SOAK', 'FAILED'), true);           // échec toujours possible
  assert.equal(sm.nextPhase('CYCLE_1'), 'CYCLE_2');
  assert.equal(sm.requiresApproval('SCHEDULER_ENABLE'), true);
  assert.equal(sm.isCanaryActive('SOAK'), true);
  assert.equal(sm.isCanaryActive('BACKUP'), false);
});

// ── Guards ──
test('awsIdentityGuard / targetGuard', () => {
  assert.equal(guards.awsIdentityGuard({ account: '1', region: 'eu-west-3' }, { account: '1', region: 'eu-west-3' }).pass, true);
  assert.equal(guards.awsIdentityGuard({ account: '1', region: 'eu-west-3' }, { account: '2', region: 'eu-west-3' }).pass, false);
  const tg = guards.targetGuard({ TARGET: 'PROD', MODE: 'PHASE5C_CANARY' }, { ecsService: 's', rdsIdentifier: 'r' }, { ecsService: 's', rdsIdentifier: 'r' });
  assert.equal(tg.pass, true);
  assert.equal(guards.targetGuard({ TARGET: 'x', MODE: 'y' }, { ecsService: 's', rdsIdentifier: 'r' }, { ecsService: 's', rdsIdentifier: 'r' }).pass, false);
});
test('businessWindow / immediateKill / safetyThreshold', () => {
  assert.equal(guards.businessWindowClassify({ lotsEndingLt1h: 1 }), 'HIGH_RISK');
  assert.equal(guards.businessWindowClassify({ lotsEndingLt1h: 0, lotsEndingLt3h: 0, lotsEndingLt6h: 0 }), 'GREEN');
  assert.equal(guards.immediateKill({ pii: 1 }).kill, true);
  assert.equal(guards.immediateKill({ pii: 0, duplicates: 0, futureLeakage: 0, bidFlow: 'PASS' }).kill, false);
  assert.equal(guards.safetyThresholdCheck({ apiLatencyMs: 100 }, { apiLatencyMs: 500 }, {}).pass, false);
  assert.equal(guards.safetyThresholdCheck({ apiLatencyMs: 100 }, { apiLatencyMs: 120 }, {}).pass, true);
});
test('watchdog lost supervision (§30/§66) — fail-safe kill', () => {
  const now = 1_000_000;
  assert.equal(guards.shouldEmergencyKill(true, now - 20 * 60000, now, 15 * 60000).kill, true);   // périmé → kill
  assert.equal(guards.shouldEmergencyKill(true, now - 60000, now, 15 * 60000).kill, false);        // frais
  assert.equal(guards.shouldEmergencyKill(false, null, now, 15 * 60000).kill, false);              // canary inactif
  assert.equal(guards.shouldEmergencyKill(true, null, now, 15 * 60000).kill, true);                // actif sans heartbeat
});
test('soakComplete horloge réelle (§40) + redaction secrets (§11)', () => {
  assert.equal(guards.soakComplete(0, 6 * 3600000, 6 * 3600000).complete, true);
  assert.equal(guards.soakComplete(0, 3 * 3600000, 6 * 3600000).complete, false);
  const red = guards.redactSecrets({ password: 'x', token: 'y', nested: { jwt: 'z', ok: 1 } });
  assert.equal(red.password, '***REDACTED***'); assert.equal(red.nested.jwt, '***REDACTED***'); assert.equal(red.nested.ok, 1);
});

// ── Flag driver (§80-§84) ──
test('flag-driver : activer ML/event/backfill INTERDIT ; collector/scheduler OK', async () => {
  const d = new fd.DryRunFlagDriver();
  await assert.rejects(() => d.setFlag(fd.FLAGS.ML, true), /FORBIDDEN/);
  await assert.rejects(() => d.setFlag(fd.FLAGS.EVENT, true), /FORBIDDEN/);
  await assert.rejects(() => d.setFlag(fd.FLAGS.BACKFILL, true), /FORBIDDEN/);
  await d.setFlag(fd.FLAGS.COLLECTOR, true); await d.setFlag(fd.FLAGS.SCHEDULER, true);
  const f = await d.getFlags();
  assert.equal(f[fd.FLAGS.COLLECTOR], true); assert.equal(f[fd.FLAGS.SCHEDULER], true);
});
test('kill-switch idempotent (§38)', async () => {
  const d = new fd.DryRunFlagDriver({ [fd.FLAGS.COLLECTOR]: true, [fd.FLAGS.SCHEDULER]: true });
  const dir = tmp();
  const st = { currentPhase: 'SOAK' };
  assert.equal(await orch.killSwitch(d, dir, st, 'r1'), true);
  assert.equal(await orch.killSwitch(d, dir, st, 'r2'), true); // rappel sûr
  const f = await d.getFlags();
  assert.equal(f[fd.FLAGS.COLLECTOR], false); assert.equal(f[fd.FLAGS.SCHEDULER], false);
});

// ── Orchestrator process behaviors ──
test('DRY-RUN complet → COMPLETE, 0 mutation PROD (§7/§64)', () => {
  const root = tmp();
  const r = runOrch(['--dry-run', '--evidence-root', root, '--run-id', 'dry1']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /DRY-RUN COMPLETE/);
  const st = readState(root, 'dry1');
  assert.equal(st.currentPhase, 'COMPLETE');
  assert.equal(Object.values(st.gates).every((g) => g === 'PASS'), true);
});
test('duplicate runner refusé (§59/§69)', () => {
  const root = tmp();
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, '.lock'), JSON.stringify({ runId: 'other', pid: 999 }));
  const r = runOrch(['--dry-run', '--evidence-root', root, '--run-id', 'mine']);
  assert.equal(r.code, 1);
  assert.match(r.out, /LOCK|déjà actif/);
});
test('emergency-stop → collector+scheduler OFF (§76)', () => {
  const root = tmp();
  const r = runOrch(['--emergency-stop', '--evidence-root', root, '--run-id', 'es1']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /KILL-SWITCH: collector OFF/);
});
test('watchdog stale heartbeat → EMERGENCY_KILL (§30/§66)', () => {
  const root = tmp(); const dir = path.join(root, 'wd1'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ runId: 'wd1', currentPhase: 'SOAK', lastHeartbeatAt: Date.now() - 60 * 60000 }));
  const r = runOrch(['--watchdog', '--evidence-root', root, '--run-id', 'wd1']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /WATCHDOG.*"kill":true|KILL-SWITCH/);
  assert.equal(readState(root, 'wd1').currentPhase, 'EMERGENCY_KILL');
});
test('fault injection → ROLLED_BACK (§65)', () => {
  const root = tmp();
  const r = runOrch(['--dry-run', '--evidence-root', root, '--run-id', 'f1', '--simulate', 'ECS_DEPLOY_FLAGS_OFF']);
  assert.match(r.out, /ROLLED_BACK/);
  assert.equal(readState(root, 'f1').currentPhase, 'ROLLED_BACK');
});
test('resume ne rejoue pas les étapes déjà faites (§6/§68)', () => {
  const root = tmp(); const dir = path.join(root, 'rs1'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ runId: 'rs1', currentPhase: 'CYCLE_2', collectorState: 'ON', schedulerState: 'ON', gates: { PREFLIGHT: 'PASS' }, soakStartedAt: Date.now() }));
  const r = runOrch(['--resume', '--evidence-root', root, '--run-id', 'rs1']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /RESUME depuis phase=CYCLE_2/);
  assert.doesNotMatch(r.out, /BUILD: PASS/); // n'a pas rejoué BUILD
});
test('execute refusé sans confirmation/allow (aucune mutation PROD)', () => {
  const root = tmp();
  const r = runOrch(['--execute', '--environment', 'prod', '--evidence-root', root, '--run-id', 'x1']);
  assert.equal(r.code, 2);
  assert.match(r.out, /REFUS execute|MAZADTN-PHASE5C-PROD/);
});
