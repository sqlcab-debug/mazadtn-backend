'use strict';
/**
 * Pilotes de flags temporels. Le driver DRY-RUN ne mute rien (in-memory + log). Le driver
 * réel n'est jamais exercé dans ce sprint (aucune exécution PROD). Dans TOUS les cas, activer
 * ML / event-driven / backfill est INTERDIT par construction (§80-§84).
 */
const FLAGS = {
  COLLECTOR: 'growth.temporalCollection.enabled',
  SCHEDULER: 'growth.temporalCollection.scheduler.enabled',
  EVENT: 'growth.temporalCollection.eventDriven.enabled',
  BACKFILL: 'growth.temporalCollection.backfill.enabled',
  ML: 'growth.ml.enabled',
  ML_TRAIN: 'growth.ml.training.enabled',
  ML_INFER: 'growth.ml.inference.enabled',
  ML_SHADOW: 'growth.ml.shadow.enabled',
};
// Seuls ces flags peuvent être mis à TRUE par l'orchestrateur.
const ENABLE_ALLOWLIST = new Set([FLAGS.COLLECTOR, FLAGS.SCHEDULER]);
// Ceux-ci ne peuvent JAMAIS être mis à TRUE (refus dur).
const ENABLE_FORBIDDEN = new Set([FLAGS.EVENT, FLAGS.BACKFILL, FLAGS.ML, FLAGS.ML_TRAIN, FLAGS.ML_INFER, FLAGS.ML_SHADOW]);

function assertSetAllowed(key, value) {
  if (value === true) {
    if (ENABLE_FORBIDDEN.has(key)) throw new Error(`FORBIDDEN: activation de ${key} interdite (§80-§84)`);
    if (!ENABLE_ALLOWLIST.has(key)) throw new Error(`FORBIDDEN: flag non autorisé à l'activation: ${key}`);
  }
}

class DryRunFlagDriver {
  constructor(initial) {
    this.flags = Object.assign({
      [FLAGS.COLLECTOR]: false, [FLAGS.SCHEDULER]: false, [FLAGS.EVENT]: false,
      [FLAGS.BACKFILL]: false, [FLAGS.ML]: false,
    }, initial || {});
    this.mutations = [];
  }
  async getFlags() { return { ...this.flags }; }
  async setFlag(key, value) {
    assertSetAllowed(key, value);
    this.flags[key] = value;
    this.mutations.push({ key, value });
    return true;
  }
  async killSwitch() { await this.setFlag(FLAGS.SCHEDULER, false); await this.setFlag(FLAGS.COLLECTOR, false); return true; }
}

/**
 * Driver RÉEL — parle à l'API admin existante (§5) :
 *   READ  : GET  {baseUrl}/admin/growth/flags   (snapshot effectif)
 *   WRITE : POST {baseUrl}/admin/growth/flags {key, value}  (RBAC admin + MFA — inchangé §31)
 * Auth : Bearer via tokenProvider() (runtime, JAMAIS en repo §6). HTTP injectable (tests mock).
 * Sécurité : read-after-write (§10), timeout (§11), retries bornés sur opérations idempotentes
 * (§12), UNKNOWN si lecture impossible (§13/§25), refus dur ML/event/backfill (§8/§30).
 * NON exercé contre la PROD dans ce sprint (execute verrouillé).
 */
class RealFlagDriver {
  constructor(opts = {}) {
    this.cfg = Object.assign({ baseUrl: '', timeoutMs: 10000, retries: 2 }, opts.cfg || {});
    this.http = opts.http || defaultHttp;                       // (method,url,{headers,body,timeoutMs}) → {status,json}
    this.tokenProvider = opts.tokenProvider || (() => process.env.PHASE5C_ADMIN_TOKEN || null);
  }
  _headers() {
    const t = this.tokenProvider();
    if (!t) throw new Error('RealFlagDriver: token opérateur absent (PHASE5C_ADMIN_TOKEN). Aucune mutation.');
    return { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' };
  }
  async getFlags() {
    try {
      const r = await this.http('GET', `${this.cfg.baseUrl}/admin/growth/flags`, { headers: this._headers(), timeoutMs: this.cfg.timeoutMs });
      if (!r || r.status !== 200 || !r.json) return null;       // → UNKNOWN côté appelant
      return r.json;
    } catch { return null; }
  }
  async _stateOf(key) {
    const f = await this.getFlags();
    if (f == null || !(key in f)) return 'UNKNOWN';
    return f[key] === true ? 'ON' : 'OFF';
  }
  getTemporalCollectorState() { return this._stateOf(FLAGS.COLLECTOR); }
  getTemporalSchedulerState() { return this._stateOf(FLAGS.SCHEDULER); }

  /** Écriture + VÉRIFICATION effective (§10). 200 seul NE suffit PAS. */
  async setFlag(key, value) {
    assertSetAllowed(key, value);                               // refus dur ML/event/backfill true
    const want = value === true;
    const idempotent = want === false;                          // désactivation = idempotente → retry autorisé
    const maxAttempts = idempotent ? Math.max(1, this.cfg.retries + 1) : 1;
    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const w = await this.http('POST', `${this.cfg.baseUrl}/admin/growth/flags`, { headers: this._headers(), body: { key, value: want }, timeoutMs: this.cfg.timeoutMs });
        if (!w || w.status !== 200) { lastErr = new Error(`write status ${w && w.status}`); continue; }
        const eff = await this._stateOf(key);                   // read-after-write
        if (eff === (want ? 'ON' : 'OFF')) return true;
        lastErr = new Error(`read-after-write mismatch: voulu=${want}, effectif=${eff}`);
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error(`setFlag(${key}) échec`);
  }

  async enableTemporalCollector() { return this.setFlag(FLAGS.COLLECTOR, true); }
  async disableTemporalCollector() { return this.setFlag(FLAGS.COLLECTOR, false); }
  async enableTemporalScheduler() { return this.setFlag(FLAGS.SCHEDULER, true); }
  async disableTemporalScheduler() { return this.setFlag(FLAGS.SCHEDULER, false); }

  async verifyTemporalState() {
    return { collector: await this.getTemporalCollectorState(), scheduler: await this.getTemporalSchedulerState() };
  }

  /** KILL order (§14) : scheduler OFF → vérif → collector OFF → vérif. Idempotent (§38). */
  async killSwitch() {
    await this.disableTemporalScheduler();
    if (await this.getTemporalSchedulerState() !== 'OFF') throw new Error('kill: scheduler pas confirmé OFF');
    await this.disableTemporalCollector();
    if (await this.getTemporalCollectorState() !== 'OFF') throw new Error('kill: collector pas confirmé OFF');
    return true;
  }
}

/** HTTP par défaut (prod) : fetch + timeout. Non utilisé dans les tests (mock injecté). */
async function defaultHttp(method, url, { headers, body, timeoutMs } = {}) {
  const ac = new AbortController();
  const to = setTimeout(() => ac.abort(), timeoutMs || 10000);
  try {
    const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ac.signal });
    let json = null; try { json = await res.json(); } catch { /* */ }
    return { status: res.status, json };
  } finally { clearTimeout(to); }
}

module.exports = { FLAGS, ENABLE_ALLOWLIST, ENABLE_FORBIDDEN, assertSetAllowed, DryRunFlagDriver, RealFlagDriver, defaultHttp };
