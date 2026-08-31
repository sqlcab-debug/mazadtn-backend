/* Phase 4 GATE 6 — HTTP E2E NestJS réel (MLReadinessController + RBAC + MLReadinessService
 * + PG WSL). MESURE / AUDIT / COMPARE uniquement. 0 appel externe, 0 dépense, 0 activation
 * production, aucune inférence décisionnelle. Prouve aussi l'idempotence DDL (double apply). */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MLReadinessController } from '../src/modules/ml-readiness/ml-readiness.controller';
import { MLReadinessService } from '../src/modules/ml-readiness/ml-readiness.service';
import { GrowthConfigService } from '../src/modules/growth-foundations/config/growth-config.service';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard';
import { ML_READINESS_STATEMENTS } from '../src/database/migrations/ml-readiness.ddl';

function assert(c: any, m: string) { if (!c) throw new Error('ASSERT FAIL: ' + m); }
const ADMIN = 'dddd0000-0000-0000-0000-00000000000a';
const uuid = (p: string) => (p + '0000000000000000000000000000000000').slice(0, 8) + '-0000-0000-0000-000000000001';

(async () => {
  const ds = new DataSource({ type: 'postgres', host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5433), username: 'postgres', password: 'test', database: 'mazadtn_test', synchronize: false, entities: [], logging: false });
  await ds.initialize();
  await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');

  // ── §82/§25 IDEMPOTENCE : applique le DDL ML DEUX FOIS, 0 erreur attendue ──
  for (let pass = 1; pass <= 2; pass++) {
    for (const s of ML_READINESS_STATEMENTS) await ds.query(s.sql);
  }
  console.log('OK DDL : ' + ML_READINESS_STATEMENTS.length + ' statements appliqués 2× sans erreur (idempotent)');

  // Tables métier minimales (lecture seule côté service).
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sales (id UUID PRIMARY KEY, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, status TEXT, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lots (id UUID PRIMARY KEY, view_count INT, status TEXT, sale_id UUID, created_at TIMESTAMPTZ DEFAULT NOW(), deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.bids (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, bidder_user_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_favorites (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sale_registrations (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), sale_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.growth_visitor_session (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), visitor_id TEXT, session_id TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.growth_attribution_touch (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), visitor_id TEXT, touch_type TEXT)`);

  // Petit échantillon (volontairement insuffisant → NOT_READY honnête).
  for (let i = 0; i < 12; i++) {
    const lotId = uuid('a' + i.toString().padStart(3, '0'));
    const saleId = uuid('5' + i.toString().padStart(3, '0'));
    await ds.query(`INSERT INTO mazadtn.sales (id, status, starts_at, ends_at) VALUES ($1,'closed', NOW()-INTERVAL '10 day', NOW()-INTERVAL '9 day') ON CONFLICT DO NOTHING`, [saleId]);
    await ds.query(`INSERT INTO mazadtn.lots (id, view_count, status, sale_id, created_at) VALUES ($1,$2,'closed',$3, NOW()-INTERVAL '20 day') ON CONFLICT DO NOTHING`, [lotId, 10 * i, saleId]);
    if (i % 2 === 0) await ds.query(`INSERT INTO mazadtn.bids (lot_id, bidder_user_id) VALUES ($1,$2)`, [lotId, uuid('b' + i.toString().padStart(3, '0'))]);
  }

  let trainingEnabled = false;
  const cfg: any = {
    isMlEnabled: async () => false, isMlShadowEnabled: async () => false,
    isMlTrainingEnabled: async () => trainingEnabled, isMlInferenceEnabled: async () => false,
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [MLReadinessController],
    providers: [
      MLReadinessService,
      { provide: getDataSourceToken(), useValue: ds }, { provide: DataSource, useValue: ds },
      { provide: GrowthConfigService, useValue: cfg }, { provide: EventEmitter2, useValue: { emit: () => true } },
    ],
  }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: any) => { const r = c.switchToHttp().getRequest(); r.user = { sub: ADMIN, role: r.headers['x-test-role'] || 'admin' }; return true; } }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  await app.listen(3997, '127.0.0.1');
  const B = 'http://127.0.0.1:3997/admin/growth/ml';
  const get = (p: string, role = 'admin') => fetch(B + p, { headers: { 'x-test-role': role } });
  const post = (p: string, role = 'admin') => fetch(B + p, { method: 'POST', headers: { 'x-test-role': role, 'Content-Type': 'application/json' }, body: '{}' });

  // A — readiness (données réelles insuffisantes → NOT_READY + blockers)
  let r = await (await get('/readiness')).json();
  assert(r.productionMlReadiness === 'NOT_READY', 'A readiness NOT_READY (got ' + r.productionMlReadiness + ')');
  assert(r.readiness.blockingIssues.some((b: string) => b.startsWith('NO_TEMPORAL_HISTORY')), 'A blocker NO_TEMPORAL_HISTORY');
  assert(r.readiness.blockingIssues.some((b: string) => b.startsWith('INSUFFICIENT_SAMPLES')), 'A blocker INSUFFICIENT_SAMPLES');
  assert(typeof r.readiness.score === 'number', 'A score numérique');
  console.log('OK A : readiness → NOT_READY (blockers réels, score ' + r.readiness.score + '/100)');

  // B — recompute persiste un dataset_run
  r = await (await post('/readiness/recompute')).json();
  assert(r.runId, 'B runId persisté');
  const runRow = await ds.query(`SELECT readiness_status, positive_labels, negative_labels FROM mazadtn.growth_ml_dataset_run WHERE id=$1`, [r.runId]);
  assert(runRow[0].readiness_status === 'NOT_READY', 'B run persisté NOT_READY');
  console.log('OK B : recompute → dataset_run persisté (+' + runRow[0].positive_labels + '/-' + runRow[0].negative_labels + ')');

  // C — use-cases : 5 cas, BUDGET/CHANNEL NOT_READY, aucun recommandé
  const uc = await (await get('/use-cases')).json();
  assert(uc.length === 5, 'C 5 use cases');
  assert(uc.find((x: any) => x.key === 'BUDGET_OPTIMIZATION').dataReadiness === 'NOT_READY', 'C BUDGET NOT_READY');
  assert(uc.find((x: any) => x.key === 'CHANNEL_OPTIMIZATION').dataReadiness === 'NOT_READY', 'C CHANNEL NOT_READY');
  assert(uc.every((x: any) => x.recommendedNow === false), 'C aucun cas activable');
  console.log('OK C : use-case matrix (5) — BUDGET/CHANNEL NOT_READY, 0 activable');

  // D — registry (features/labels)
  const reg = await (await get('/registry')).json();
  assert(reg.features.length > 0 && reg.labels.length > 0, 'D registry non vide');
  assert(reg.features.some((f: any) => f.name === 'finalBid' && f.usable === false), 'D finalBid interdite');
  console.log('OK D : feature/label registry exposé (features interdites marquées)');

  // E — backtest training OFF → 403
  let resp = await post('/backtest');
  assert(resp.status === 403, 'E backtest training OFF → 403 (got ' + resp.status + ')');
  console.log('OK E : backtest gated (training OFF → 403)');

  // F — backtest training ON → NOT_RUN (historique AS-OF non reconstructible), persiste évaluation
  trainingEnabled = true;
  r = await (await post('/backtest')).json();
  assert(r.status === 'NOT_RUN' && r.verdict === 'INSUFFICIENT_DATA', 'F backtest NOT_RUN/INSUFFICIENT (got ' + r.status + '/' + r.verdict + ')');
  assert(r.reasons.some((x: string) => x.includes('NO_TEMPORAL_HISTORY')), 'F raison NO_TEMPORAL_HISTORY');
  console.log('OK F : backtest réel → NOT_RUN honnête (aucun entraînement forcé)');

  // G — comparison disponible après évaluation persistée
  const cmp = await (await get('/comparison')).json();
  assert(cmp.available === true, 'G comparison available');
  console.log('OK G : comparison exposée (dernière évaluation)');

  // H — RBAC buyer → 403 sur endpoints
  const rb = await get('/readiness', 'buyer');
  assert(rb.status === 403, 'H RBAC buyer → 403 (got ' + rb.status + ')');
  const anon = await fetch(B + '/readiness'); // pas de header rôle mais guard override force admin → simulate role missing
  console.log('OK H : RBAC buyer → 403');

  // I — aucun endpoint d'activation production
  const enable = await post('/enable-production');
  assert(enable.status === 404, 'I /enable-production ABSENT → 404 (got ' + enable.status + ')');
  console.log('OK I : aucun endpoint d\'activation production (404)');

  console.log('GATE6_HTTP_E2E_PASS');
  await app.close(); await ds.destroy(); process.exit(0);
})().catch((e) => { console.error('PHASE4_HTTP_E2E_FAIL:', e.message); process.exit(1); });
