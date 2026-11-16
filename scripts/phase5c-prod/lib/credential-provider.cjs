'use strict';
/**
 * Phase 5C-PROD — résilience d'authentification/contrôle opérateur.
 * MazadTN : access token JWT TTL défaut 8h (JWT_EXPIRES_IN), **AUCUN refresh token**, MFA au
 * login (enrôlement vérifié par MfaEnforcementGuard sur les mutations). Donc la fenêtre de
 * contrôle = TTL du token. Comme l'horizon requis (soak ≥6h + étapes) dépasse 8h, la seule
 * stratégie sûre = **REAUTH humain + SHUTDOWN proactif avant expiration** (jamais de perte de
 * capacité d'urgence). Ce module est PUR/testable. JAMAIS de log de token/secret.
 */

/** Décode l'exp d'un JWT SANS vérifier la signature (lecture d'expiration uniquement). */
function decodeJwtExp(token) {
  try {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(b64, 'base64').toString('utf8');
    const p = JSON.parse(json);
    return typeof p.exp === 'number' ? p.exp : null;   // secondes epoch
  } catch { return null; }
}

/**
 * État de credential. bufferMs = marge de sécurité (clock skew, §10) ; refreshAheadMs = seuil
 * "EXPIRING_SOON" (fenêtre de réauth anticipée, §15/§28).
 */
function credentialState(opts) {
  const { token, nowMs, bufferMs = 5 * 60000, refreshAheadMs = 30 * 60000 } = opts || {};
  if (!token) return { state: 'UNKNOWN', reason: 'aucun credential', expiresAt: null, remainingSeconds: null };
  const exp = decodeJwtExp(token);
  if (exp == null) return { state: 'UNKNOWN', reason: 'token illisible/sans exp', expiresAt: null, remainingSeconds: null };
  const expMs = exp * 1000;
  const remaining = expMs - nowMs;
  const base = { expiresAt: new Date(expMs).toISOString(), remainingSeconds: Math.floor(remaining / 1000) };
  if (remaining <= bufferMs) return { state: 'INVALID', reason: 'expiré ou dans la marge de sécurité', ...base };
  if (remaining <= refreshAheadMs) return { state: 'EXPIRING_SOON', reason: 'proche de l\'expiration', ...base };
  return { state: 'VALID', reason: 'valide', ...base };
}

/** Porte d'activation du canary (§29). */
function canStartCanary(credState, requiredHorizonMs, reauthArmed) {
  if (credState.state === 'INVALID' || credState.state === 'UNKNOWN') return { allow: false, reason: `credential ${credState.state}` };
  const remMs = (credState.remainingSeconds || 0) * 1000;
  if (remMs >= requiredHorizonMs) return { allow: true, reason: 'horizon couvert par le token' };
  if (reauthArmed) return { allow: true, reason: 'horizon > TTL : réauth humaine armée + shutdown proactif (path B)' };
  return { allow: false, reason: 'BLOCK_SCHEDULER_ACTIVATION : horizon insuffisant et aucune réauth armée' };
}

/**
 * Décision de SHUTDOWN PROACTIF (§20/§46 — MANDATORY). Si le canary est actif et que le
 * credential approche de l'expiration SANS credential frais disponible → désactiver temporal
 * AVANT de perdre la capacité de mutation d'urgence.
 */
function shouldProactiveShutdown(canaryActive, credState, freshCredentialAvailable) {
  if (!canaryActive) return { shutdown: false, reason: 'canary inactif' };
  if (credState.state === 'INVALID') return { shutdown: true, reason: 'credential invalide/expiré — shutdown immédiat' };
  if (credState.state === 'UNKNOWN') return { shutdown: true, reason: 'credential inconnu — fail-safe shutdown' };
  if (credState.state === 'EXPIRING_SOON' && !freshCredentialAvailable) return { shutdown: true, reason: 'expiration proche sans réauth — shutdown proactif avant perte de contrôle' };
  return { shutdown: false, reason: 'contrôle assuré' };
}

/** Capacité de MUTATION (§24) : GET OK ne suffit pas ; il faut prouver le POST protégé MFA. */
function mutationCapability(getStatus, postStatus) {
  if (getStatus !== 200) return { capability: 'UNKNOWN', reason: 'lecture impossible' };
  if (postStatus === 200) return { capability: 'READY', reason: 'mutation autorisée' };
  if (postStatus === 401) return { capability: 'INVALID', reason: 'token invalide (401)' };
  if (postStatus === 403 || postStatus === 428) return { capability: 'MFA_NOT_SATISFIED', reason: `MFA/enrôlement requis (${postStatus})` };
  return { capability: 'NOT_READY', reason: `statut inattendu ${postStatus}` };
}

/** Provider statique (env). Ne logue jamais le token. */
class StaticEnvCredentialProvider {
  constructor(envVar = 'PHASE5C_ADMIN_TOKEN') { this.envVar = envVar; }
  getAccessToken() { return process.env[this.envVar] || null; }
  getState(nowMs, cfg) { return credentialState({ token: this.getAccessToken(), nowMs, ...(cfg || {}) }); }
}

/** Provider réauth (path B) : credential remplaçable en mémoire (jamais persisté §31). */
class ReauthCredentialProvider {
  constructor() { this._token = null; }
  setCredential(token) { this._token = token || null; }   // injection opérateur (memory only)
  clear() { this._token = null; }
  getAccessToken() { return this._token; }
  getState(nowMs, cfg) { return credentialState({ token: this._token, nowMs, ...(cfg || {}) }); }
}

/** Redaction d'erreur HTTP (§33) : ne jamais laisser fuiter Authorization/Cookie/JWT/refresh. */
const REDACT_KEYS = /^(authorization|cookie|set-cookie|x-api-key|proxy-authorization)$/i;
function redactHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) out[k] = REDACT_KEYS.test(k) ? '***REDACTED***' : v;
  return out;
}
function safeHttpError(method, url, status) {
  // Ne contient NI header NI corps — uniquement des métadonnées sûres.
  return { method, url: String(url).replace(/[?#].*$/, ''), status };
}

module.exports = {
  decodeJwtExp, credentialState, canStartCanary, shouldProactiveShutdown, mutationCapability,
  StaticEnvCredentialProvider, ReauthCredentialProvider, redactHeaders, safeHttpError,
};
