'use strict';
/**
 * Abstraction AWS. READ-ONLY réel (execFile de `aws`, jamais `exec`+concat shell). AUCUNE
 * mutation (pas de create-snapshot / update-service ici — ces méthodes sont explicitement
 * marquées MUTATION et non appelées dans ce sprint). Injectable (tests mock `runner`).
 */
const { execFile } = require('child_process');

function defaultRunner(args, timeoutMs) {
  return new Promise((resolve) => {
    execFile('aws', args, { timeout: timeoutMs || 20000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return resolve({ ok: false, error: String(err.message || 'aws error'), stdout: '', stderr: String(stderr || '') });
      let json = null; try { json = JSON.parse(stdout); } catch { /* non-JSON ok */ }
      resolve({ ok: true, json, stdout: String(stdout || '') });
    });
  });
}

class RealAwsDriver {
  constructor(opts = {}) {
    this.cfg = opts.cfg || {};
    this.runner = opts.runner || defaultRunner;      // (argsArray, timeoutMs) → {ok,json,error}
    this.region = this.cfg.region || 'eu-west-3';
    this.timeoutMs = this.cfg.awsTimeoutMs || 20000;
  }
  async _run(args) { return this.runner([...args, '--region', this.region, '--output', 'json'], this.timeoutMs); }

  // ── READ-ONLY ──
  async callerIdentity() {
    const r = await this.runner(['sts', 'get-caller-identity', '--output', 'json'], this.timeoutMs);
    if (!r.ok || !r.json) return { account: null, arn: null, ok: false };
    return { account: r.json.Account, arn: r.json.Arn, region: this.region, ok: true };
  }
  async describeService() {
    const r = await this._run(['ecs', 'describe-services', '--cluster', this.cfg.ecsCluster, '--services', this.cfg.ecsService]);
    if (!r.ok || !r.json || !r.json.services || !r.json.services[0]) return { ok: false };
    const s = r.json.services[0];
    return { ok: true, ecsService: s.serviceName, taskDefinition: s.taskDefinition, desired: s.desiredCount, running: s.runningCount, status: s.status };
  }
  async describeRds() {
    const r = await this._run(['rds', 'describe-db-instances', '--db-instance-identifier', this.cfg.rdsIdentifier]);
    if (!r.ok || !r.json || !r.json.DBInstances || !r.json.DBInstances[0]) return { ok: false };
    const d = r.json.DBInstances[0];
    return { ok: true, rdsIdentifier: d.DBInstanceIdentifier, engine: d.Engine, version: d.EngineVersion, status: d.DBInstanceStatus,
      backupRetentionPeriod: d.BackupRetentionPeriod, latestRestorableTime: d.LatestRestorableTime, multiAz: d.MultiAZ, storage: d.AllocatedStorage };
  }
  async describeSnapshots() {
    const r = await this._run(['rds', 'describe-db-snapshots', '--db-instance-identifier', this.cfg.rdsIdentifier]);
    return r.ok && r.json ? { ok: true, snapshots: (r.json.DBSnapshots || []).map((s) => ({ id: s.DBSnapshotIdentifier, status: s.Status, createdAt: s.SnapshotCreateTime })) } : { ok: false };
  }

  // ── MUTATION (déclarées mais NON appelées dans ce sprint ; opérateur/runbook only) ──
  async createSnapshotMUTATION() { throw new Error('MUTATION AWS interdite dans ce sprint (create-db-snapshot). Voir runbook opérateur.'); }
  async updateServiceMUTATION() { throw new Error('MUTATION AWS interdite dans ce sprint (ecs update-service). Voir runbook opérateur.'); }
}

/** Driver dry-run : identité/ressources SIMULÉES depuis la config (jamais d'appel AWS). */
class DryRunAwsDriver {
  constructor(opts = {}) { this.cfg = opts.cfg || {}; }
  async callerIdentity() { return { account: this.cfg.awsAccount, arn: `arn:aws:iam::${this.cfg.awsAccount}:user/DRYRUN`, region: this.cfg.region, ok: true, simulated: true }; }
  async describeService() { return { ok: true, ecsService: this.cfg.ecsService, taskDefinition: `${this.cfg.ecsService}:DRYRUN`, desired: 1, running: 1, status: 'ACTIVE', simulated: true }; }
  async describeRds() { return { ok: true, rdsIdentifier: this.cfg.rdsIdentifier, engine: 'postgres', version: '15.17', status: 'available', backupRetentionPeriod: 7, latestRestorableTime: null, multiAz: false, storage: 20, simulated: true }; }
  async describeSnapshots() { return { ok: true, snapshots: [], simulated: true }; }
  async createSnapshotMUTATION() { return { ok: true, simulated: true, note: 'dry-run: aucune snapshot réelle' }; }
  async updateServiceMUTATION() { return { ok: true, simulated: true, note: 'dry-run: aucun update-service réel' }; }
}

module.exports = { RealAwsDriver, DryRunAwsDriver, defaultRunner };
