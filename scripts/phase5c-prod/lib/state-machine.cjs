'use strict';
/**
 * Phase 5C-PROD orchestrator — state machine PUR (testable, sans effet de bord).
 * Séquence stricte : aucun saut d'étape (§12/§13). Chaque gate doit persister PASS
 * avant transition. États terminaux + états d'échec/sécurité.
 */
const ORDER = [
  'PREFLIGHT', 'AWS_IDENTITY', 'PROD_BASELINE', 'BACKUP', 'BUILD', 'ECR',
  'ECS_DEPLOY_FLAGS_OFF', 'APPLICATION_SMOKE', 'DDL_VERIFY', 'MANUAL_CAPTURE', 'MANUAL_GATE',
  'COLLECTOR_ENABLE', 'SCHEDULER_ENABLE', 'CYCLE_1', 'CYCLE_2', 'CYCLE_3', 'SOAK',
  'KILL_SWITCH_TEST', 'REENABLE', 'POST_REENABLE_CYCLE', 'FINAL_EVALUATION', 'COMPLETE',
];
const TERMINAL = new Set(['COMPLETE', 'STOPPED', 'ROLLED_BACK', 'FAILED', 'EMERGENCY_KILL']);
const FAILURE = new Set(['STOPPED', 'ROLLED_BACK', 'FAILED', 'EMERGENCY_KILL']);

/** Transitions dangereuses nécessitant un ACK opérateur explicite (§14). */
const APPROVAL_REQUIRED = new Set(['BACKUP', 'MANUAL_CAPTURE', 'SCHEDULER_ENABLE']);

function indexOf(phase) { return ORDER.indexOf(phase); }
function isTerminal(phase) { return TERMINAL.has(phase); }
function isFailure(phase) { return FAILURE.has(phase); }

/** Étape suivante autorisée (progression d'EXACTEMENT une étape). */
function nextPhase(phase) {
  const i = indexOf(phase);
  if (i < 0 || i >= ORDER.length - 1) return null;
  return ORDER[i + 1];
}

/** Transition valide ? Interdit tout saut ; autorise uniquement +1 ou passage en échec. */
function canTransition(from, to) {
  if (FAILURE.has(to)) return true;                 // on peut toujours basculer en échec/kill
  if (from === to) return true;
  return nextPhase(from) === to;                    // sinon uniquement l'étape immédiatement suivante
}

/** L'entrée dans `to` nécessite-t-elle un ACK opérateur ? */
function requiresApproval(to) { return APPROVAL_REQUIRED.has(to); }

/** La collecte temporelle est-elle « armée » (canary actif) à cette phase ? */
function isCanaryActive(phase) {
  const armed = ['COLLECTOR_ENABLE', 'SCHEDULER_ENABLE', 'CYCLE_1', 'CYCLE_2', 'CYCLE_3', 'SOAK', 'REENABLE', 'POST_REENABLE_CYCLE', 'FINAL_EVALUATION'];
  return armed.includes(phase);
}

module.exports = { ORDER, TERMINAL, FAILURE, APPROVAL_REQUIRED, indexOf, isTerminal, isFailure, nextPhase, canTransition, requiresApproval, isCanaryActive };
