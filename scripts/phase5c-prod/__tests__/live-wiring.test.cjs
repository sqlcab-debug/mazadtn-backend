'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');

const factory = require('../lib/driver-factory.cjs');
const { RealFlagDriver, DryRunFlagDriver, FLAGS } = require('../lib/flag-driver.cjs');
const { RealAwsDriver, DryRunAwsDriver } = require('../lib/aws-driver.cjs');
const orch = require('../orchestrator.cjs');

const ORCH = path.join(__dirname, '..', 'orchestrator.cjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'p5c-live-'));
function runOrch(args, env) {
  try { return { code: 0, out: execFileSync('node', [ORCH, ...args], { encoding: 'utf8', env: { ...process.env, ...(env || {}) } }) }; }
  catch (e) { return { code: e.status || 1, out: (e.stdout || '') + (e.stderr || '') }; }
}
const CFG = { awsAccount: '814383264208', region: 'eu-west-3', ecsCluster: 'mazadtn-prod', ecsService: 'mazadtn-prod-backend', rdsIdentifier: 'mazadtn-prod-postgres', soakRequiredMs: 0, requiredControlHorizonMs: 1000, flagBackend: { baseUrl: 'http://x', retries: 1, timeoutMs: 500 } };

// mock HTTP flag server
function flagServer(init = {}, opts = {}) {
  const state = Object.assign({ [FLAGS.COLLECTOR]: false, [FLAGS.SCHEDULER]: false, [FLAGS.EVENT]: false, [FLAGS.BACKFILL]: false, [FLAGS.ML]: false }, init);
  const http = async (method, url, { body } = {}) => {
    if (method === 'GET') return opts.readFail ? { status: 500, json: null } : { status: 200, json: { ...state } };
    state[body.key] = body.value === true; return { status: 200, json: { ok: true } };
  };
  return { state, driver: new RealFlagDriver({ cfg: CFG.flagBackend, http, tokenProvider: () => 'tok' }) };
}
// mock AWS runner
function awsRunner(account) {
  return (args) => {
    if (args[0] === 'sts') return Promise.resolve({ ok: true, json: { Account: account, Arn: `arn:aws:iam::${account}:user/T` } });
    if (args[0] === 'ecs') return Promise.resolve({ ok: true, json: { services: [{ serviceName: CFG.ecsService, taskDefinition: 'td:5', desiredCount: 1, runningCount: 1, status: 'ACTIVE' }] } });
    if (args[0] === 'rds' && args[1] === 'describe-db-instances') return Promise.resolve({ ok: true, json: { DBInstances: [{ DBInstanceIdentifier: CFG.rdsIdentifier, Engine: 'postgres', EngineVersion: '15.17', DBInstanceStatus: 'available', BackupRetentionPeriod: 7, MultiAZ: false, AllocatedStorage: 20 }] } });
    return Promise.resolve({ ok: true, json: { DBSnapshots: [] } });
  };
}
const goodHooks = () => ({
  build: async () => ({ ok: true }), deploy: async () => ({ ok: true }), ddl: async () => ({ ok: true }),
  manualCapture: async () => ({ eligible: 5, processed: 5, created: 5, failures: 0, duplicates: 0, pii: 0, futureLeakage: 0, syntheticHistory: 0, quality: { COMPLETE: 5 } }),
  cycle: async () => ({ duration: 1000, lots: 5, created: 5, failures: 0, duplicates: 0, pii: 0, futureLeakage: 0, syntheticHistory: 0 }),
});
const ctx = () => { const dir = tmp(); return { dir, runId: 'lw', root: dir }; };
const validCred = { getState: () => ({ state: 'VALID', remainingSeconds: 99999, expiresAt: new Date(Date.now() + 9e7).toISOString() }) };

// §26 static + factory
test('factory : REAL→Real drivers ; sinon→Dry (jamais Dry pour un vrai canary)', () => {
  assert.ok(factory.selectFlagDriver(true, CFG, { tokenProvider: () => 't' }) instanceof RealFlagDriver);
  assert.ok(factory.selectFlagDriver(false, CFG) instanceof DryRunFlagDriver);
  assert.ok(factory.selectAwsDriver(true, CFG) instanceof RealAwsDriver);
  assert.ok(factory.selectAwsDriver(false, CFG) instanceof DryRunAwsDriver);
  assert.equal(factory.realControlRequested({ environment: 'prod' }, { PHASE5C_ALLOW_EXECUTE: '1' }), true);
  assert.equal(factory.realControlRequested({ environment: 'dev' }, { PHASE5C_ALLOW_EXECUTE: '1' }), false);
  assert.equal(factory.realControlRequested({ environment: 'prod' }, {}), false);
});

// §24 AWS real driver (mock runner)
test('RealAwsDriver read-only via mock + mutations interdites', async () => {
  const d = new RealAwsDriver({ cfg: CFG, runner: awsRunner('814383264208') });
  assert.equal((await d.callerIdentity()).account, '814383264208');
  assert.equal((await d.describeService()).taskDefinition, 'td:5');
  assert.equal((await d.describeRds()).backupRetentionPeriod, 7);
  await assert.rejects(() => d.createSnapshotMUTATION(), /MUTATION AWS interdite/);
  await assert.rejects(() => d.updateServiceMUTATION(), /MUTATION AWS interdite/);
});

// execute fail-closed gates (§25 tests 2-5)
test('execute refuse: sans confirm / mauvais env / sans ALLOW / sans token', () => {
  const root = tmp();
  assert.equal(runOrch(['--execute', '--environment', 'prod', '--evidence-root', root, '--run-id', 'e1'], { PHASE5C_ALLOW_EXECUTE: '1', PHASE5C_ADMIN_TOKEN: 't' }).code, 2); // no confirm
  assert.equal(runOrch(['--execute', '--environment', 'dev', '--confirm', 'MAZADTN-PHASE5C-PROD', '--evidence-root', root, '--run-id', 'e2'], { PHASE5C_ALLOW_EXECUTE: '1', PHASE5C_ADMIN_TOKEN: 't' }).code, 2); // wrong env
  assert.equal(runOrch(['--execute', '--environment', 'prod', '--confirm', 'MAZADTN-PHASE5C-PROD', '--evidence-root', root, '--run-id', 'e3'], { PHASE5C_ADMIN_TOKEN: 't', PHASE5C_ALLOW_EXECUTE: '' }).code, 2); // no ALLOW
  const r = runOrch(['--execute', '--environment', 'prod', '--confirm', 'MAZADTN-PHASE5C-PROD', '--evidence-root', root, '--run-id', 'e4'], { PHASE5C_ALLOW_EXECUTE: '1', PHASE5C_ADMIN_TOKEN: '' });
  assert.equal(r.code, 2); assert.match(r.out, /credential opérateur.*requis|REFUS execute/);
});

// §13/§14/§17 full REAL-mode state machine via injected mocks (0 réseau/AWS réel)
test('REAL runStateMachine (mocks) → LIVE_COMPLETE, flags pilotés, kill+reenable', async () => {
  const fs2 = flagServer(); const c = ctx();
  const r = await orch.runStateMachine({ mode: 'execute' }, CFG, c, {
    flags: fs2.driver, aws: new RealAwsDriver({ cfg: CFG, runner: awsRunner('814383264208') }), real: true,
    credentialProvider: validCred, hooks: goodHooks(), now: () => Date.now(),
  });
  assert.equal(r.verdict, 'LIVE_COMPLETE', JSON.stringify(r.state.gates));
  assert.equal(fs2.state[FLAGS.COLLECTOR], true); assert.equal(fs2.state[FLAGS.SCHEDULER], true); // réactivés en fin
  assert.equal(fs2.state[FLAGS.EVENT], false); assert.equal(fs2.state[FLAGS.ML], false);         // jamais activés
});

test('REAL : AWS identity mismatch → STOP', async () => {
  const fs2 = flagServer(); const c = ctx();
  const r = await orch.runStateMachine({ mode: 'execute' }, CFG, c, {
    flags: fs2.driver, aws: new RealAwsDriver({ cfg: CFG, runner: awsRunner('999999') }), real: true,
    credentialProvider: validCred, hooks: goodHooks(),
  });
  assert.equal(r.verdict, 'STOPPED'); assert.equal(r.state.gates.AWS_IDENTITY, 'FAIL');
});

test('REAL : flag interdit ON au départ (event) → STOP', async () => {
  const fs2 = flagServer({ [FLAGS.EVENT]: true }); const c = ctx();
  const r = await orch.runStateMachine({ mode: 'execute' }, CFG, c, {
    flags: fs2.driver, aws: new RealAwsDriver({ cfg: CFG, runner: awsRunner('814383264208') }), real: true,
    credentialProvider: validCred, hooks: goodHooks(),
  });
  assert.equal(r.verdict, 'STOPPED'); assert.equal(r.state.gates.ECS_DEPLOY_FLAGS_OFF, 'FAIL');
});

test('REAL : flags UNKNOWN (GET KO) → HOLD', async () => {
  const fs2 = flagServer({}, { readFail: true }); const c = ctx();
  const r = await orch.runStateMachine({ mode: 'execute' }, CFG, c, {
    flags: fs2.driver, aws: new RealAwsDriver({ cfg: CFG, runner: awsRunner('814383264208') }), real: true,
    credentialProvider: validCred, hooks: goodHooks(),
  });
  assert.equal(r.verdict, 'HOLD'); assert.equal(r.state.gates.ECS_DEPLOY_FLAGS_OFF, 'HOLD');
});

test('REAL : manual capture PII → STOP au MANUAL_GATE', async () => {
  const fs2 = flagServer(); const c = ctx();
  const hooks = goodHooks(); hooks.manualCapture = async () => ({ eligible: 5, processed: 5, created: 5, failures: 0, duplicates: 0, pii: 1, futureLeakage: 0, syntheticHistory: 0, quality: {} });
  const r = await orch.runStateMachine({ mode: 'execute' }, CFG, c, {
    flags: fs2.driver, aws: new RealAwsDriver({ cfg: CFG, runner: awsRunner('814383264208') }), real: true, credentialProvider: validCred, hooks,
  });
  assert.equal(r.verdict, 'STOPPED'); assert.equal(r.state.gates.MANUAL_GATE, 'FAIL');
});

test('REAL : soak <requis → SOAK_IN_PROGRESS (jamais PASS)', async () => {
  const fs2 = flagServer(); const c = ctx();
  const r = await orch.runStateMachine({ mode: 'execute' }, Object.assign({}, CFG, { soakRequiredMs: 6 * 3600000 }), c, {
    flags: fs2.driver, aws: new RealAwsDriver({ cfg: CFG, runner: awsRunner('814383264208') }), real: true,
    credentialProvider: validCred, hooks: goodHooks(), now: () => Date.now(),
  });
  assert.equal(r.verdict, 'SOAK_IN_PROGRESS');
});
