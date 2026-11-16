'use strict';
/**
 * Sélection des drivers selon le MODE. RÈGLE (§5/§26) :
 *  - REAL mode  → RealFlagDriver + RealAwsDriver (mutations flags réelles, lectures AWS réelles).
 *  - sinon      → DryRunFlagDriver + DryRunAwsDriver (aucun effet, tests/dry-run/failure-injection).
 * DryRun* ne doit JAMAIS piloter un canary PROD réel (execute/emergency-stop réel/watchdog réel).
 */
const { DryRunFlagDriver, RealFlagDriver } = require('./flag-driver.cjs');
const { DryRunAwsDriver, RealAwsDriver } = require('./aws-driver.cjs');

/**
 * Détermine si un contrôle RÉEL est demandé (fail-closed) : environnement prod + autorisation
 * explicite d'exécution. Utilisé par execute, emergency-stop réel et watchdog réel.
 */
function realControlRequested(a, env = process.env) {
  return a && a.environment === 'prod' && env.PHASE5C_ALLOW_EXECUTE === '1';
}

function selectFlagDriver(realMode, cfg, deps = {}) {
  if (realMode) {
    return new RealFlagDriver({ cfg: (cfg && cfg.flagBackend) || {}, http: deps.http, tokenProvider: deps.tokenProvider });
  }
  return deps.dryFlags || new DryRunFlagDriver(deps.dryInitial);
}

function selectAwsDriver(realMode, cfg, deps = {}) {
  if (realMode) return new RealAwsDriver({ cfg, runner: deps.runner });
  return deps.dryAws || new DryRunAwsDriver({ cfg });
}

module.exports = { realControlRequested, selectFlagDriver, selectAwsDriver };
