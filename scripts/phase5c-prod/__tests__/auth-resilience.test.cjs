'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const c = require('../lib/credential-provider.cjs');

const ORCH = path.join(__dirname, '..', 'orchestrator.cjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'p5c-auth-'));
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jwt = (expDeltaSec) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: 'op', role: 'admin', exp: Math.floor(Date.now() / 1000) + expDeltaSec })}.sig`;
function runOrch(args, env) {
  try { return { code: 0, out: execFileSync('node', [ORCH, ...args], { encoding: 'utf8', env: { ...process.env, ...(env || {}) } }) }; }
  catch (e) { return { code: e.status || 1, out: (e.stdout || '') + (e.stderr || '') }; }
}
const NOW = Date.now();

// §42 expiry states
test('§3/§42 decodeJwtExp + credentialState (valid/expiring/expired/unknown)', () => {
  assert.equal(typeof c.decodeJwtExp(jwt(3600)), 'number');
  assert.equal(c.decodeJwtExp('malformed'), null);
  assert.equal(c.decodeJwtExp(b64url({ alg: 'x' }) + '.' + b64url({ sub: 'x' }) + '.s'), null); // pas d'exp
  assert.equal(c.credentialState({ token: jwt(10 * 3600), nowMs: NOW }).state, 'VALID');
  assert.equal(c.credentialState({ token: jwt(10 * 60), nowMs: NOW }).state, 'EXPIRING_SOON'); // <30m
  assert.equal(c.credentialState({ token: jwt(60), nowMs: NOW }).state, 'INVALID');           // <5m buffer
  assert.equal(c.credentialState({ token: null, nowMs: NOW }).state, 'UNKNOWN');
  assert.equal(c.credentialState({ token: 'bad', nowMs: NOW }).state, 'UNKNOWN');
});

// §29 start gate — horizon vs TTL
test('§29 canStartCanary : bloque si horizon > TTL sans réauth ; autorise avec réauth armée', () => {
  const horizon = 11 * 3600000;
  assert.equal(c.canStartCanary(c.credentialState({ token: jwt(12 * 3600), nowMs: NOW }), horizon, false).allow, true); // token couvre
  assert.equal(c.canStartCanary(c.credentialState({ token: jwt(8 * 3600), nowMs: NOW }), horizon, false).allow, false); // 8h<11h, pas de réauth
  assert.equal(c.canStartCanary(c.credentialState({ token: jwt(8 * 3600), nowMs: NOW }), horizon, true).allow, true);   // path B
  assert.equal(c.canStartCanary(c.credentialState({ token: jwt(60), nowMs: NOW }), horizon, true).allow, false);       // INVALID
});

// §20/§46 proactive shutdown — MANDATORY
test('§46 shouldProactiveShutdown : expiring sans réauth → shutdown AVANT expiration', () => {
  const expiring = c.credentialState({ token: jwt(10 * 60), nowMs: NOW });
  assert.equal(c.shouldProactiveShutdown(true, expiring, false).shutdown, true);   // proactif
  assert.equal(c.shouldProactiveShutdown(true, expiring, true).shutdown, false);   // credential frais dispo
  assert.equal(c.shouldProactiveShutdown(true, c.credentialState({ token: jwt(60), nowMs: NOW }), false).shutdown, true); // INVALID
  assert.equal(c.shouldProactiveShutdown(true, c.credentialState({ token: null, nowMs: NOW }), false).shutdown, true);    // UNKNOWN fail-safe
  assert.equal(c.shouldProactiveShutdown(false, expiring, false).shutdown, false); // canary inactif
});

// §24/§49/§50 read vs write capability
test('§24 mutationCapability : GET≠preuve ; 401→INVALID ; 403/428→MFA', () => {
  assert.equal(c.mutationCapability(200, 200).capability, 'READY');
  assert.equal(c.mutationCapability(200, 401).capability, 'INVALID');
  assert.equal(c.mutationCapability(200, 403).capability, 'MFA_NOT_SATISFIED');
  assert.equal(c.mutationCapability(200, 428).capability, 'MFA_NOT_SATISFIED');
  assert.equal(c.mutationCapability(500, 200).capability, 'UNKNOWN');
});

// §33/§44 secret redaction
test('§33/§44 redactHeaders + safeHttpError (aucun secret)', () => {
  const r = c.redactHeaders({ Authorization: 'Bearer SECRET', Cookie: 'x', 'X-Ok': 'v' });
  assert.equal(r.Authorization, '***REDACTED***'); assert.equal(r.Cookie, '***REDACTED***'); assert.equal(r['X-Ok'], 'v');
  const e = c.safeHttpError('POST', 'http://x/admin/growth/flags?token=SECRET', 403);
  assert.doesNotMatch(JSON.stringify(e), /SECRET/);
});

// §17/§35 provider reauth memory-only
test('ReauthCredentialProvider : credential en mémoire, remplaçable, jamais persistant', () => {
  const p = new c.ReauthCredentialProvider();
  assert.equal(p.getState(NOW).state, 'UNKNOWN');
  p.setCredential(jwt(10 * 3600));
  assert.equal(p.getState(NOW).state, 'VALID');
  p.clear();
  assert.equal(p.getAccessToken(), null);
});

// ── Process : watchdog + credential ──
test('§18 watchdog : heartbeat frais + token VALID → PAS de kill', () => {
  const root = tmp(); const dir = path.join(root, 'w1'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ runId: 'w1', currentPhase: 'SOAK', lastHeartbeatAt: Date.now() }));
  const r = runOrch(['--watchdog', '--evidence-root', root, '--run-id', 'w1'], { PHASE5C_ADMIN_TOKEN: jwt(10 * 3600) });
  assert.match(r.out, /"kill":false/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).currentPhase, 'SOAK');
});
test('§20/§46 watchdog : token EXPIRING → shutdown proactif (EMERGENCY_KILL)', () => {
  const root = tmp(); const dir = path.join(root, 'w2'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ runId: 'w2', currentPhase: 'SOAK', lastHeartbeatAt: Date.now() }));
  const r = runOrch(['--watchdog', '--evidence-root', root, '--run-id', 'w2'], { PHASE5C_ADMIN_TOKEN: jwt(8 * 60) });
  assert.match(r.out, /"kill":true|KILL-SWITCH/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).currentPhase, 'EMERGENCY_KILL');
});
test('§19 watchdog : token EXPIRED → kill', () => {
  const root = tmp(); const dir = path.join(root, 'w3'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ runId: 'w3', currentPhase: 'SOAK', lastHeartbeatAt: Date.now() }));
  const r = runOrch(['--watchdog', '--evidence-root', root, '--run-id', 'w3'], { PHASE5C_ADMIN_TOKEN: jwt(-100) });
  assert.match(r.out, /"kill":true|KILL-SWITCH/);
});
test('§35 status expose credential state SANS token', () => {
  const root = tmp();
  const r = runOrch(['--status', '--evidence-root', root, '--run-id', 's1'], { PHASE5C_ADMIN_TOKEN: jwt(10 * 3600) });
  assert.match(r.out, /"state": "VALID"/);
  assert.doesNotMatch(r.out, /eyJ|sig|Bearer/); // aucun token/JWT
});
test('§40/§41 resume ne charge JAMAIS de token depuis le disque', () => {
  const root = tmp(); const dir = path.join(root, 'rs'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ runId: 'rs', currentPhase: 'CYCLE_2', gates: {} }));
  const r = runOrch(['--resume', '--evidence-root', root, '--run-id', 'rs']);
  assert.equal(r.code, 0, r.out);
  const st = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  assert.equal('token' in st, false); assert.equal('accessToken' in st, false);
});
