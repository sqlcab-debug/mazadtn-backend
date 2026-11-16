/**
 * k6-mazadtn.js — Test de charge contrôlé MazadTN
 * ================================================
 *
 * OBJECTIF : mesurer le plafond réel du backend (latence p50/p95, taux d'erreur,
 * débit soutenable) sous montée en charge progressive, AVEC arrêt automatique
 * dès que la plateforme se dégrade (p95 > seuil ou taux d'erreur > seuil).
 *
 * SÉCURITÉ (défauts) :
 *   - 100 % LECTURE SEULE par défaut (aucune écriture en base).
 *   - Détail de lot DÉSACTIVÉ par défaut (il incrémente le compteur de vues → écriture).
 *   - Login DÉSACTIVÉ par défaut (bcrypt + events sécurité + rate-limit).
 *   - Seuils d'arrêt auto (abortOnFail) : p95 > 2 s OU erreurs > 5 % → k6 stoppe.
 *
 * ⚠️ RATE-LIMITER : le backend limite ~120 req/min PAR IP (ProxyThrottlerGuard,
 * clé = CF-Connecting-IP / X-Forwarded-For / req.ip). Depuis UNE seule machine,
 * la charge est donc plafonnée à ~2 req/s → tu mesures la limite, pas le backend.
 * Pour un VRAI test de saturation il faut, au choix :
 *   (a) une charge DISTRIBUÉE (k6 Cloud, ou plusieurs runners = plusieurs IP), OU
 *   (b) un SKIP throttle temporaire pour l'en-tête/IP de test — passe alors
 *       BYPASS_HEADER_NAME + BYPASS_HEADER_VALUE (à câbler côté backend le temps du test).
 * ET un créneau HORS POINTE (0 enchère active) OU un environnement PRÉPROD.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * USAGE
 *   Installer k6 : https://k6.io/docs/get-started/installation/  (winget install k6)
 *
 *   # 1) Baseline prod-safe (lecture seule, doux) :
 *   k6 run load-test/k6-mazadtn.js
 *
 *   # 2) Montée personnalisée :
 *   k6 run -e MAX_VUS=200 -e HOLD=3m load-test/k6-mazadtn.js
 *
 *   # 3) Test complet PRÉPROD (avec détail lot + login bcrypt) :
 *   k6 run -e BASE_URL=https://preprod.example/api \
 *          -e INCLUDE_LOT_DETAIL=true -e INCLUDE_LOGIN=true \
 *          -e TEST_EMAIL=loadtest@mazadtn.tn -e TEST_PASSWORD='***' \
 *          -e MAX_VUS=300 load-test/k6-mazadtn.js
 *
 *   # 4) Avec bypass throttle (skip câblé côté backend) :
 *   k6 run -e BYPASS_HEADER_NAME=x-loadtest-key -e BYPASS_HEADER_VALUE='secret' ...
 *
 * VARIABLES (-e KEY=VALUE) :
 *   BASE_URL           (def https://api.mazadtn.com/api)
 *   MAX_VUS            (def 50)   VUs cibles au palier max
 *   RAMP              (def 1m)   durée de montée vers chaque palier
 *   HOLD              (def 2m)   durée de maintien au palier max
 *   THRESH_P95_MS     (def 2000) seuil p95 d'arrêt auto (ms)
 *   THRESH_ERR_RATE   (def 0.05) seuil taux d'erreur d'arrêt auto
 *   THINK_MIN/THINK_MAX (def 0.5/2.0) temps de réflexion entre requêtes (s)
 *   INCLUDE_LOT_DETAIL (def false)  ⚠️ écrit (compteur de vues)
 *   INCLUDE_LOGIN      (def false)  ⚠️ bcrypt + events + rate-limit ; requiert TEST_EMAIL/TEST_PASSWORD
 *   BYPASS_HEADER_NAME / BYPASS_HEADER_VALUE (opt) en-tête de skip throttle
 */

import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Trend, Rate, Counter } from 'k6/metrics';
import exec from 'k6/execution';

// ── Configuration (env) ──────────────────────────────────────────────────────
const BASE_URL = __ENV.BASE_URL || 'https://api.mazadtn.com/api';
const MAX_VUS = parseInt(__ENV.MAX_VUS || '50', 10);
const RAMP = __ENV.RAMP || '1m';
const HOLD = __ENV.HOLD || '2m';
const THRESH_P95_MS = parseInt(__ENV.THRESH_P95_MS || '2000', 10);
const THRESH_ERR_RATE = parseFloat(__ENV.THRESH_ERR_RATE || '0.05');
const THINK_MIN = parseFloat(__ENV.THINK_MIN || '0.5');
const THINK_MAX = parseFloat(__ENV.THINK_MAX || '2.0');
const INCLUDE_LOT_DETAIL = (__ENV.INCLUDE_LOT_DETAIL || 'false') === 'true';
const INCLUDE_LOGIN = (__ENV.INCLUDE_LOGIN || 'false') === 'true';
const TEST_EMAIL = __ENV.TEST_EMAIL || '';
const TEST_PASSWORD = __ENV.TEST_PASSWORD || '';
const BYPASS_HEADER_NAME = __ENV.BYPASS_HEADER_NAME || '';
const BYPASS_HEADER_VALUE = __ENV.BYPASS_HEADER_VALUE || '';

// En-têtes communs (+ bypass throttle optionnel).
const COMMON_HEADERS = { Accept: 'application/json' };
if (BYPASS_HEADER_NAME && BYPASS_HEADER_VALUE) {
  COMMON_HEADERS[BYPASS_HEADER_NAME] = BYPASS_HEADER_VALUE;
}

// ── Métriques personnalisées (par endpoint) ──────────────────────────────────
const tLotsActive = new Trend('lat_lots_active', true);
const tPublicStats = new Trend('lat_public_stats', true);
const tHealth = new Trend('lat_health', true);
const tLotDetail = new Trend('lat_lot_detail', true);
const tLogin = new Trend('lat_login', true);
const rate429 = new Rate('rate_throttled_429'); // % de requêtes plafonnées par le rate-limiter
const rate5xx = new Rate('rate_server_5xx');
const cReq = new Counter('req_total');

// ── Profil de montée en charge (paliers progressifs) ─────────────────────────
// 10 % → 25 % → 50 % → 100 % des VUs cibles, puis maintien, puis redescente.
export const options = {
  scenarios: {
    ramp: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: RAMP, target: Math.max(1, Math.ceil(MAX_VUS * 0.1)) },
        { duration: RAMP, target: Math.max(1, Math.ceil(MAX_VUS * 0.25)) },
        { duration: RAMP, target: Math.max(1, Math.ceil(MAX_VUS * 0.5)) },
        { duration: RAMP, target: MAX_VUS },
        { duration: HOLD, target: MAX_VUS },
        { duration: '30s', target: 0 },
      ],
      gracefulStop: '15s',
    },
  },
  // ARRÊT AUTOMATIQUE : si le p95 global dépasse le seuil OU si le taux d'échec
  // dépasse le seuil, k6 abandonne le run (protège la plateforme).
  thresholds: {
    http_req_duration: [
      { threshold: `p(95)<${THRESH_P95_MS}`, abortOnFail: true, delayAbortEval: '30s' },
    ],
    http_req_failed: [
      { threshold: `rate<${THRESH_ERR_RATE}`, abortOnFail: true, delayAbortEval: '30s' },
    ],
    rate_server_5xx: [
      { threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '30s' },
    ],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  discardResponseBodies: false, // on lit les corps au setup pour construire le pool de lots
};

// ── setup() : construit un pool d'IDs de lots pour les hits « détail » ────────
export function setup() {
  const res = http.get(`${BASE_URL}/lots/active`, { headers: COMMON_HEADERS });
  let lotIds = [];
  try {
    const body = res.json();
    const arr = Array.isArray(body) ? body : body.items || body.data || [];
    lotIds = arr.map((l) => l.id || l.uuid).filter(Boolean).slice(0, 100);
  } catch (_) { /* pool vide → scénario détail ignoré */ }
  console.log(`[setup] BASE_URL=${BASE_URL} | lots en pool=${lotIds.length} | MAX_VUS=${MAX_VUS}`);
  console.log(`[setup] lecture seule=${!INCLUDE_LOT_DETAIL && !INCLUDE_LOGIN} | détail=${INCLUDE_LOT_DETAIL} | login=${INCLUDE_LOGIN}`);
  if (BYPASS_HEADER_NAME) console.log(`[setup] bypass throttle via en-tête « ${BYPASS_HEADER_NAME} »`);
  return { lotIds };
}

function think() {
  sleep(THINK_MIN + Math.random() * (THINK_MAX - THINK_MIN));
}

function record(res, trend) {
  cReq.add(1);
  trend.add(res.timings.duration);
  rate429.add(res.status === 429);
  rate5xx.add(res.status >= 500);
}

// ── VU : mix pondéré d'actions (majorité lecture) ────────────────────────────
export default function (data) {
  const r = Math.random();

  if (r < 0.55) {
    // 55 % — catalogue actif (tape la base : chemin le plus représentatif)
    group('lots_active', () => {
      const res = http.get(`${BASE_URL}/lots/active`, {
        headers: COMMON_HEADERS,
        tags: { name: 'lots_active' },
      });
      record(res, tLotsActive);
      check(res, { 'lots_active 200': (x) => x.status === 200 });
    });
  } else if (r < 0.75) {
    // 20 % — stats publiques (léger)
    group('public_stats', () => {
      const res = http.get(`${BASE_URL}/analytics/public-stats`, {
        headers: COMMON_HEADERS,
        tags: { name: 'public_stats' },
      });
      record(res, tPublicStats);
      check(res, { 'public_stats 200': (x) => x.status === 200 });
    });
  } else if (r < 0.9) {
    // 15 % — health (très léger, référence réseau)
    group('health', () => {
      const res = http.get(`${BASE_URL.replace(/\/api$/, '')}/health`, {
        headers: COMMON_HEADERS,
        tags: { name: 'health' },
      });
      record(res, tHealth);
      check(res, { 'health 200': (x) => x.status === 200 });
    });
  } else if (INCLUDE_LOT_DETAIL && data.lotIds.length > 0) {
    // 10 % — détail de lot (⚠️ écrit le compteur de vues → préprod/maintenance)
    group('lot_detail', () => {
      const id = data.lotIds[Math.floor(Math.random() * data.lotIds.length)];
      const res = http.get(`${BASE_URL}/lots/${id}`, {
        headers: COMMON_HEADERS,
        tags: { name: 'lot_detail' },
      });
      record(res, tLotDetail);
      check(res, { 'lot_detail 2xx': (x) => x.status >= 200 && x.status < 300 });
    });
  } else {
    // repli lecture seule
    const res = http.get(`${BASE_URL}/lots/active`, {
      headers: COMMON_HEADERS,
      tags: { name: 'lots_active' },
    });
    record(res, tLotsActive);
  }

  // Scénario login (bcrypt) — seulement 1 VU/itération occasionnelle pour ne pas
  // exploser le rate-limit (10/min) hors bypass. ⚠️ préprod recommandé.
  if (INCLUDE_LOGIN && TEST_EMAIL && TEST_PASSWORD && exec.scenario.iterationInTest % 20 === 0) {
    group('login', () => {
      const res = http.post(
        `${BASE_URL}/auth/login`,
        JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
        { headers: { ...COMMON_HEADERS, 'Content-Type': 'application/json' }, tags: { name: 'login' } },
      );
      record(res, tLogin);
      check(res, { 'login 200/201': (x) => x.status === 200 || x.status === 201 });
    });
  }

  think();
}

// ── Résumé lisible en fin de run ─────────────────────────────────────────────
export function handleSummary(data) {
  const m = data.metrics;
  const g = (name, stat) => {
    const v = m[name] && m[name].values ? m[name].values[stat] : undefined;
    return v === undefined ? 'n/a' : Math.round(v * 100) / 100;
  };
  const lines = [];
  lines.push('══════════════════════════════════════════════════════');
  lines.push('  RÉSUMÉ TEST DE CHARGE MazadTN');
  lines.push('══════════════════════════════════════════════════════');
  lines.push(`  Requêtes totales   : ${g('req_total', 'count')}`);
  lines.push(`  Débit (req/s)      : ${g('http_reqs', 'rate')}`);
  lines.push(`  Latence globale    : p50=${g('http_req_duration', 'med')}ms  p95=${g('http_req_duration', 'p(95)')}ms  p99=${g('http_req_duration', 'p(99)')}ms  max=${g('http_req_duration', 'max')}ms`);
  lines.push(`  Taux d'échec       : ${(g('http_req_failed', 'rate') * 100).toFixed(2)}%`);
  lines.push(`  429 (rate-limited) : ${(g('rate_throttled_429', 'rate') * 100).toFixed(2)}%  ← élevé = charge plafonnée par IP, PAS le backend`);
  lines.push(`  5xx (serveur)      : ${(g('rate_server_5xx', 'rate') * 100).toFixed(2)}%`);
  lines.push('  — Latence p95 par endpoint —');
  lines.push(`    /lots/active     : ${g('lat_lots_active', 'p(95)')}ms`);
  lines.push(`    /public-stats    : ${g('lat_public_stats', 'p(95)')}ms`);
  lines.push(`    /health          : ${g('lat_health', 'p(95)')}ms`);
  if (INCLUDE_LOT_DETAIL) lines.push(`    /lots/:id        : ${g('lat_lot_detail', 'p(95)')}ms`);
  if (INCLUDE_LOGIN) lines.push(`    /auth/login      : ${g('lat_login', 'p(95)')}ms`);
  lines.push('══════════════════════════════════════════════════════');
  const text = lines.join('\n');
  return {
    stdout: '\n' + text + '\n',
    'load-test/last-run-summary.json': JSON.stringify(data, null, 2),
  };
}
