/* Phase 5C-PROD remediation — HTTP/DB E2E de l'alerting temporel runtime (PG WSL).
 * Prouve : DDL idempotence (incl. growth_temporal_alert), dédup, résolution, réouverture,
 * fail-open (alerting cassé n'interrompt pas la collecte), RBAC, health + métriques runtime,
 * 0 PII. AUCUN PROD, 0 externe, 0 dépense. */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { TemporalCollectionController } from '../src/modules/temporal-collection/temporal-collection.controller';
import { TemporalGrowthDataService } from '../src/modules/temporal-collection/temporal-growth-data.service';
import { TemporalAlertService } from '../src/modules/temporal-collection/alerting/temporal-alert.service';
import { TemporalMetrics } from '../src/modules/temporal-collection/alerting/temporal-metrics';
import { GrowthConfigService } from '../src/modules/growth-foundations/config/growth-config.service';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard';
import { TEMPORAL_COLLECTION_STATEMENTS } from '../src/database/migrations/temporal-collection.ddl';
import { TemporalAlertCondition } from '../src/modules/temporal-collection/alerting/temporal-alert.types';

function assert(c: any, m: string) { if (!c) throw new Error('ASSERT FAIL: ' + m); }
const ADMIN = 'dddd0000-0000-0000-0000-00000000000a';
const uuid = (p: string, i = 1) => (p + '0'.repeat(20)).slice(0, 8) + '-0000-0000-0000-' + String(i).padStart(12, '0');
const cond = (over: Partial<TemporalAlertCondition> = {}): TemporalAlertCondition =>
  ({ type: 'TEMPORAL_CYCLE_OVERLAP', active: true, severity: 'CRITICAL', scope: 'collector', reason: 'test', details: { overlap: true }, ...over });

(async () => {
  const ds = new DataSource({ type: 'postgres', host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5433), username: 'postgres', password: 'test', database: 'mazadtn_test', synchronize: false, entities: [], logging: false });
  await ds.initialize();
  await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');

  // §50/§62 DDL idempotence 2× (inclut growth_temporal_alert)
  for (let p = 1; p <= 2; p++) for (const s of TEMPORAL_COLLECTION_STATEMENTS) await ds.query(s.sql);
  console.log('OK DDL : ' + TEMPORAL_COLLECTION_STATEMENTS.length + ' statements 2× sans erreur (idempotent, growth_temporal_alert inclus)');

  // Tables métier minimales + seed
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.categories (id UUID PRIMARY KEY, name_fr TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sellers (id UUID PRIMARY KEY, seller_type TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sales (id UUID PRIMARY KEY, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, status TEXT, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lots (id UUID PRIMARY KEY, title TEXT, description TEXT, category_id UUID, seller_id UUID, location_city TEXT, location_governorate TEXT, starting_price NUMERIC, reserve_price NUMERIC, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, view_count INT, bid_count INT, status TEXT, sale_id UUID, created_at TIMESTAMPTZ DEFAULT NOW(), deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_photos (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_favorites (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.bids (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, bidder_user_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sale_registrations (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), sale_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_plan (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), sale_id UUID, status TEXT)`);
  const sale = uuid('5a1e0001');
  await ds.query(`INSERT INTO mazadtn.sales VALUES ($1, NOW()+INTERVAL '2 day', NOW()+INTERVAL '3 day','upcoming',NULL) ON CONFLICT DO NOTHING`, [sale]);
  for (let i = 1; i <= 5; i++) await ds.query(`INSERT INTO mazadtn.lots (id,title,description,view_count,bid_count,status,sale_id) VALUES ($1,'L'||$2,'desc',$3,1,'active',$4) ON CONFLICT DO NOTHING`, [uuid('aaaa', i), i, 10 * i, sale]);

  const cfg: any = {
    isEnabled: async () => true, isTemporalCollectionEnabled: async () => true, isTemporalSchedulerEnabled: async () => true,
    isTemporalEventDrivenEnabled: async () => false, isTemporalBackfillEnabled: async () => false, isMlTrainingEnabled: async () => false,
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [TemporalCollectionController],
    providers: [TemporalGrowthDataService, TemporalAlertService, TemporalMetrics,
      { provide: getDataSourceToken(), useValue: ds }, { provide: DataSource, useValue: ds },
      { provide: GrowthConfigService, useValue: cfg }, { provide: EventEmitter2, useValue: { emit: () => true } }],
  }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: any) => { const r = c.switchToHttp().getRequest(); r.user = { sub: ADMIN, role: r.headers['x-test-role'] || 'admin' }; return true; } }).compile();
  const app = moduleRef.createNestApplication();
  await app.init(); await app.listen(4001, '127.0.0.1');
  const svc = app.get(TemporalGrowthDataService);
  const alerts = app.get(TemporalAlertService);
  const metrics = app.get(TemporalMetrics);
  const B = 'http://127.0.0.1:4001/admin/growth/data-collection';
  const get = (p: string, role = 'admin') => fetch(B + p, { headers: { 'x-test-role': role } });

  // A — cycle réel → métriques runtime réelles
  await svc.captureActiveBatch(Date.now());
  const m = metrics.snapshot();
  assert(m.temporal_cycle_total >= 1 && (m.temporal_snapshot_total as number) > 0, 'A métriques runtime (cycle/snapshot > 0)');
  console.log('OK A : métriques runtime réelles (cycles=' + m.temporal_cycle_total + ', snapshots=' + m.temporal_snapshot_total + ')');

  // B — DEDUP : condition active répétée → 1 seule alerte active, occurrences++
  await alerts.apply([cond()], 'test', true, true);
  await alerts.apply([cond()], 'test', true, true);
  await alerts.apply([cond()], 'test', true, true);
  let a = await ds.query(`SELECT * FROM mazadtn.growth_temporal_alert WHERE alert_type='TEMPORAL_CYCLE_OVERLAP' AND state IN ('OPEN','ACKNOWLEDGED')`);
  assert(a.length === 1 && a[0].occurrences === 3, 'B dédup : 1 active, occurrences=3 (got ' + a.length + '/' + (a[0] && a[0].occurrences) + ')');
  console.log('OK B : dédup (1 alerte active, occurrences=3)');

  // C — RESOLUTION : condition inactive → RESOLVED
  await alerts.apply([cond({ active: false })], 'test', true, true);
  a = await ds.query(`SELECT state FROM mazadtn.growth_temporal_alert WHERE alert_type='TEMPORAL_CYCLE_OVERLAP' AND state IN ('OPEN','ACKNOWLEDGED')`);
  const resolved = await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_temporal_alert WHERE alert_type='TEMPORAL_CYCLE_OVERLAP' AND state='RESOLVED'`);
  assert(a.length === 0 && resolved[0].n === 1, 'C résolution (0 active, 1 resolved)');
  console.log('OK C : auto-résolution (RESOLVED)');

  // D — REOPEN : condition redevient active → nouvelle occurrence OPEN
  await alerts.apply([cond()], 'test', true, true);
  a = await ds.query(`SELECT * FROM mazadtn.growth_temporal_alert WHERE alert_type='TEMPORAL_CYCLE_OVERLAP' AND state='OPEN'`);
  const total = await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_temporal_alert WHERE alert_type='TEMPORAL_CYCLE_OVERLAP'`);
  assert(a.length === 1 && total[0].n === 2, 'D réouverture (1 nouvelle OPEN, 2 lignes total)');
  console.log('OK D : réouverture après résolution (nouvelle occurrence)');

  // E — FAIL-OPEN : alerting avec DB cassée ne lève jamais
  const brokenDs: any = { query: async () => { throw new Error('db down'); } };
  const failSvc = new TemporalAlertService(brokenDs, new TemporalMetrics(), { emit: () => true } as any);
  let threw = false;
  try { await failSvc.apply([cond()], 'test', true, true); } catch { threw = true; }
  assert(!threw, 'E fail-open : apply ne lève jamais même DB cassée');
  console.log('OK E : fail-open (alerting cassé ne propage aucune exception)');

  // F — COLLECTOR fail-open indépendant de l'alerting : table d'alerte absente, la collecte tourne
  await ds.query(`ALTER TABLE mazadtn.growth_temporal_alert RENAME TO growth_temporal_alert_bak`);
  const res = await svc.captureActiveBatch(Date.now() + 60 * 60000); // nouveau bucket
  const biz = await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.lots WHERE deleted_at IS NULL`);
  assert(res.lots === 5 && biz[0].n === 5, 'F collecte + métier OK malgré alerting cassé');
  await ds.query(`ALTER TABLE mazadtn.growth_temporal_alert_bak RENAME TO growth_temporal_alert`);
  console.log('OK F : collecte + métier intacts malgré table alerte absente (isolation fail-open)');

  // G — RBAC
  assert((await get('/alerts', 'buyer')).status === 403, 'G RBAC buyer → 403');
  assert((await get('/alerts', 'admin')).status === 200, 'G RBAC admin → 200');
  console.log('OK G : RBAC (buyer 403 / admin 200)');

  // H — health endpoint + métriques
  const health = await (await get('/alerts/health')).json();
  assert(health.health && health.metrics && typeof health.metrics.temporal_snapshot_total === 'number', 'H health + metrics');
  console.log('OK H : health=' + health.health + ' (active=' + health.activeAlerts + ')');

  // I — PII scan sur details d'alerte
  const rows = await ds.query(`SELECT details::text d FROM mazadtn.growth_temporal_alert`);
  const pii = rows.filter((r: any) => /email|phone|@|visitor_id|session_id|\brib\b|token/i.test(r.d || ''));
  assert(pii.length === 0, 'I PII=0 dans details');
  console.log('OK I : PII=0 dans les détails d\'alerte');

  // J — CONCURRENCE (§31) : 20 évaluations SIMULTANÉES de la même condition → 1 seule active
  const cc = () => cond({ type: 'SCHEDULER_DRIFT_HIGH', severity: 'WARNING', details: { driftMs: 999999 } });
  await Promise.all(Array.from({ length: 20 }, () => alerts.apply([cc()], 'test', true, true)));
  const conc = await ds.query(`SELECT COUNT(*)::int n, MAX(occurrences) occ FROM mazadtn.growth_temporal_alert WHERE alert_type='SCHEDULER_DRIFT_HIGH' AND state IN ('OPEN','ACKNOWLEDGED')`);
  assert(conc[0].n === 1, 'J concurrence : 1 seule alerte active (got ' + conc[0].n + ')');
  assert(conc[0].occ === 20, 'J occurrences comptées correctement sous concurrence (got ' + conc[0].occ + ')');
  console.log('OK J : concurrence 20× → 1 active, occurrences=20 (upsert atomique)');

  console.log('GATE_PHASE5C_ALERTING_E2E_PASS');
  await app.close(); await ds.destroy(); process.exit(0);
})().catch((e) => { console.error('PHASE5C_ALERTING_E2E_FAIL:', e.message); process.exit(1); });
