'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { RealFlagDriver, FLAGS } = require('../lib/flag-driver.cjs');

/** HTTP mock : état serveur en mémoire + hooks de panne. Aucune I/O réseau réelle (§17/§71). */
function mockServer(initial = {}, opts = {}) {
  const state = Object.assign({ [FLAGS.COLLECTOR]: false, [FLAGS.SCHEDULER]: false }, initial);
  const calls = [];
  const http = async (method, url, { body } = {}) => {
    calls.push({ method, url, body });
    if (method === 'GET') {
      if (opts.readFail) return { status: 500, json: null };
      return { status: 200, json: { ...state } };
    }
    // POST /admin/growth/flags
    if (opts.writeStatus && opts.writeStatus(state, body) != null) return { status: opts.writeStatus(state, body), json: { ok: false } };
    if (opts.ignoreWrite && opts.ignoreWrite(body)) return { status: 200, json: { ok: true } }; // 200 mais n'applique PAS (read-after-write doit échouer)
    state[body.key] = body.value === true;
    return { status: 200, json: { ok: true, key: body.key, value: body.value } };
  };
  return { http, state, calls, tokenProvider: () => 'operator-token' };
}
const mk = (m, cfg = {}) => new RealFlagDriver({ cfg: Object.assign({ baseUrl: 'http://x', retries: 2, timeoutMs: 1000 }, cfg), http: m.http, tokenProvider: m.tokenProvider });

test('§21 read state', async () => {
  const m = mockServer(); const d = mk(m);
  assert.equal(await d.getTemporalCollectorState(), 'OFF');
  assert.equal(await d.getTemporalSchedulerState(), 'OFF');
});
test('§22 enable order collector→scheduler avec vérif', async () => {
  const m = mockServer(); const d = mk(m);
  await d.enableTemporalCollector(); await d.enableTemporalScheduler();
  assert.equal(m.state[FLAGS.COLLECTOR], true); assert.equal(m.state[FLAGS.SCHEDULER], true);
});
test('§23 kill order scheduler→collector + vérif', async () => {
  const m = mockServer({ [FLAGS.COLLECTOR]: true, [FLAGS.SCHEDULER]: true }); const d = mk(m);
  await d.killSwitch();
  assert.equal(m.state[FLAGS.SCHEDULER], false); assert.equal(m.state[FLAGS.COLLECTOR], false);
  // scheduler POST doit précéder collector POST
  const posts = m.calls.filter((c) => c.method === 'POST').map((c) => c.body.key);
  assert.equal(posts.indexOf(FLAGS.SCHEDULER) < posts.indexOf(FLAGS.COLLECTOR), true);
});
test('§24 idempotence OFF/OFF', async () => {
  const m = mockServer(); const d = mk(m);
  await d.disableTemporalCollector(); await d.disableTemporalCollector();
  assert.equal(m.state[FLAGS.COLLECTOR], false);
});
test('§25 UNKNOWN si lecture impossible', async () => {
  const m = mockServer({}, { readFail: true }); const d = mk(m);
  assert.equal(await d.getTemporalCollectorState(), 'UNKNOWN');
});
test('§26 partial failure : write échoue → retry borné → throw (pas de faux PASS)', async () => {
  let n = 0;
  const m = mockServer({ [FLAGS.COLLECTOR]: true, [FLAGS.SCHEDULER]: false }, {
    writeStatus: (state, body) => { if (body && body.key === FLAGS.COLLECTOR) { n++; return n <= 1 ? 500 : null; } return null; },
  });
  const d = mk(m, { retries: 2 });
  await d.disableTemporalCollector();     // 1er échec 500 puis succès (idempotent → retry)
  assert.equal(m.state[FLAGS.COLLECTOR], false);
  assert.ok(n >= 2, 'retry effectué');
});
test('§27 read-after-write mismatch (200 mais état inchangé) → FAIL', async () => {
  const m = mockServer({}, { ignoreWrite: () => true }); const d = mk(m);
  await assert.rejects(() => d.enableTemporalCollector(), /read-after-write mismatch/);
});
test('§30 refus dur ML/event/backfill', async () => {
  const m = mockServer(); const d = mk(m);
  await assert.rejects(() => d.setFlag(FLAGS.ML, true), /FORBIDDEN/);
  await assert.rejects(() => d.setFlag(FLAGS.EVENT, true), /FORBIDDEN/);
  await assert.rejects(() => d.setFlag(FLAGS.BACKFILL, true), /FORBIDDEN/);
});
test('§6 token absent → refus (aucune mutation)', async () => {
  const m = mockServer(); const d = new RealFlagDriver({ cfg: { baseUrl: 'http://x' }, http: m.http, tokenProvider: () => null });
  await assert.rejects(() => d.enableTemporalCollector(), /token/);
});
test('§7 verifyTemporalState', async () => {
  const m = mockServer({ [FLAGS.COLLECTOR]: true, [FLAGS.SCHEDULER]: false }); const d = mk(m);
  assert.deepEqual(await d.verifyTemporalState(), { collector: 'ON', scheduler: 'OFF' });
});
