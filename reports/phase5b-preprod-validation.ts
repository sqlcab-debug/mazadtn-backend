/* PHASE 5B — PREPROD Temporal Collection Validation.
 * Environnement : PostgreSQL 16 LOCAL ÉPHÉMÈRE (Docker/WSL, db=mazadtn_test, localhost:5433,
 * NODE_ENV≠production, aucune connexion PROD/AWS). Données = FIXTURES contrôlées (aucune copie PII PROD).
 * Exécute le VRAI collecteur sur plusieurs cycles réels + mesures réelles. 0 ML, 0 externe, 0 dépense.
 * PROD JAMAIS touchée. */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { TemporalCollectionController } from '../src/modules/temporal-collection/temporal-collection.controller';
import { TemporalGrowthDataService } from '../src/modules/temporal-collection/temporal-growth-data.service';
import { MLReadinessService } from '../src/modules/ml-readiness/ml-readiness.service';
import { GrowthConfigService } from '../src/modules/growth-foundations/config/growth-config.service';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard';
import { TEMPORAL_COLLECTION_STATEMENTS } from '../src/database/migrations/temporal-collection.ddl';
import { ML_READINESS_STATEMENTS } from '../src/database/migrations/ml-readiness.ddl';
import { DirtyRegistry } from '../src/modules/temporal-collection/debounce';
import { SNAPSHOT_VERSION } from '../src/modules/temporal-collection/temporal.constants';

function assert(c: any, m: string) { if (!c) throw new Error('ASSERT FAIL: ' + m); }
const ADMIN = 'dddd0000-0000-0000-0000-00000000000a';
const uuid = (p: string, i = 1) => (p + '0'.repeat(20)).slice(0, 8) + '-0000-0000-0000-' + String(i).padStart(12, '0');
const HOUR = 3600000, MIN = 60000;
const R: any = { env: {}, ddl: {}, cycles: [], growth: {}, quality: {}, ops: {}, ml: {}, coverage: {} };

(async () => {
  const ds = new DataSource({ type: 'postgres', host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5433), username: 'postgres', password: 'test', database: 'mazadtn_test', synchronize: false, entities: [], logging: false });
  await ds.initialize();

  // §3/§4 — PREUVE NON-PROD
  const envRow = await ds.query(`SELECT current_database() db, inet_server_addr() host, current_setting('TimeZone') tz, version() v`);
  R.env = { database: envRow[0].db, host: String(envRow[0].host || 'local-socket'), timezone: envRow[0].tz, nodeEnv: process.env.NODE_ENV || 'test', isProd: false };
  assert(R.env.database === 'mazadtn_test', 'cible NON-PROD (db=mazadtn_test)');
  assert(process.env.NODE_ENV !== 'production', 'NODE_ENV != production');
  console.log('OK ENV : PREPROD-local prouvé non-prod (db=' + R.env.database + ', tz=' + R.env.timezone + ', NODE_ENV=' + R.env.nodeEnv + ')');

  await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');

  // §6 DDL idempotence avec chronométrage
  const t0 = Date.now();
  for (const s of [...TEMPORAL_COLLECTION_STATEMENTS, ...ML_READINESS_STATEMENTS]) await ds.query(s.sql);
  const p1 = Date.now() - t0;
  const t1 = Date.now();
  for (const s of [...TEMPORAL_COLLECTION_STATEMENTS, ...ML_READINESS_STATEMENTS]) await ds.query(s.sql);
  const p2 = Date.now() - t1;
  const idxCount = await ds.query(`SELECT COUNT(*)::int n FROM pg_indexes WHERE schemaname='mazadtn' AND tablename IN ('growth_lot_temporal_snapshot','growth_lot_outcome')`);
  R.ddl = { statements: TEMPORAL_COLLECTION_STATEMENTS.length, pass1Ms: p1, pass2Ms: p2, indexes: idxCount[0].n, errors: 0 };
  console.log(`OK DDL : 2 passes (${p1}ms / ${p2}ms), ${idxCount[0].n} index, 0 erreur (idempotent)`);

  // Tables métier minimales + fixtures contrôlées (aucune donnée PROD).
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.categories (id UUID PRIMARY KEY, name_fr TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sellers (id UUID PRIMARY KEY, seller_type TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sales (id UUID PRIMARY KEY, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, status TEXT, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lots (id UUID PRIMARY KEY, title TEXT, description TEXT, category_id UUID, seller_id UUID, location_city TEXT, location_governorate TEXT, starting_price NUMERIC, reserve_price NUMERIC, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, view_count INT, bid_count INT, status TEXT, sale_id UUID, created_at TIMESTAMPTZ DEFAULT NOW(), deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_photos (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_favorites (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.bids (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, bidder_user_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sale_registrations (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), sale_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.growth_campaign_plan (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), sale_id UUID, status TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.growth_visitor_session (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), visitor_id TEXT, session_id TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.growth_attribution_touch (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), visitor_id TEXT, touch_type TEXT)`);
  const CAT = uuid('cccccccc'), SEL = uuid('eeeeeeee');
  await ds.query(`INSERT INTO mazadtn.categories VALUES ($1,'Engins BTP') ON CONFLICT DO NOTHING`, [CAT]);
  await ds.query(`INSERT INTO mazadtn.sellers VALUES ($1,'pro') ON CONFLICT DO NOTHING`, [SEL]);
  const desc = 'Chariot telescopique JCB, bon etat, disponible aux encheres. '.repeat(4);
  const NLOTS = 60;
  const activeSale = uuid('5a1e0001');
  await ds.query(`INSERT INTO mazadtn.sales VALUES ($1, NOW()+INTERVAL '2 day', NOW()+INTERVAL '3 day','upcoming',NULL) ON CONFLICT DO NOTHING`, [activeSale]);
  const lotIds: string[] = [];
  for (let i = 1; i <= NLOTS; i++) {
    const id = uuid('aaaa', i); lotIds.push(id);
    await ds.query(`INSERT INTO mazadtn.lots (id,title,description,category_id,seller_id,location_governorate,starting_price,view_count,bid_count,status,sale_id) VALUES ($1,'JCB '||$6,$2,$3,$4,'Sfax',15000,$5,2,'active',$7) ON CONFLICT DO NOTHING`, [id, desc, CAT, SEL, 10 * i, i, activeSale]);
  }
  const endedLot = uuid('bbbb0001'), endedSale = uuid('5a1e0002');
  await ds.query(`INSERT INTO mazadtn.sales VALUES ($1, NOW()-INTERVAL '10 day', NOW()-INTERVAL '9 day','closed',NULL) ON CONFLICT DO NOTHING`, [endedSale]);
  await ds.query(`INSERT INTO mazadtn.lots (id,title,description,category_id,seller_id,location_governorate,starting_price,view_count,bid_count,status,sale_id) VALUES ($1,'Clos',$2,$3,$4,'Sfax',9000,300,4,'sold',$5) ON CONFLICT DO NOTHING`, [endedLot, desc, CAT, SEL, endedSale]);
  await ds.query(`INSERT INTO mazadtn.bids (lot_id,bidder_user_id) VALUES ($1,$2),($1,$3)`, [endedLot, uuid('b1'), uuid('b2')]);

  // Comptes métier AVANT (non-régression au niveau données).
  const bizBefore = await ds.query(`SELECT (SELECT COUNT(*) FROM mazadtn.lots) l, (SELECT COUNT(*) FROM mazadtn.bids) b, (SELECT COUNT(*) FROM mazadtn.sales) s`);

  let flags = { enabled: false, scheduler: false, eventDriven: false, backfill: false };
  const cfg: any = {
    isEnabled: async () => true,
    isTemporalCollectionEnabled: async () => flags.enabled,
    isTemporalSchedulerEnabled: async () => flags.scheduler,
    isTemporalEventDrivenEnabled: async () => flags.eventDriven,
    isTemporalBackfillEnabled: async () => flags.backfill,
    isMlTrainingEnabled: async () => false,
  };
  // §7 état initial des flags : tout OFF.
  assert(!flags.enabled && !flags.scheduler && !flags.eventDriven && !flags.backfill, '§7 flags initiaux tous OFF');
  console.log('OK FLAGS : état initial OFF (enabled/scheduler/eventDriven/backfill)');

  const moduleRef = await Test.createTestingModule({
    controllers: [TemporalCollectionController],
    providers: [TemporalGrowthDataService, MLReadinessService,
      { provide: getDataSourceToken(), useValue: ds }, { provide: DataSource, useValue: ds },
      { provide: GrowthConfigService, useValue: cfg }, { provide: EventEmitter2, useValue: { emit: () => true } }],
  }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: any) => { const r = c.switchToHttp().getRequest(); r.user = { sub: ADMIN, role: r.headers['x-test-role'] || 'admin' }; return true; } }).compile();
  const app = moduleRef.createNestApplication();
  await app.init(); await app.listen(3999, '127.0.0.1');
  const svc = app.get(TemporalGrowthDataService);
  const ml = app.get(MLReadinessService);
  const B = 'http://127.0.0.1:3999/admin/growth/data-collection';
  const post = (p: string, body: any = {}, role = 'admin') => fetch(B + p, { method: 'POST', headers: { 'x-test-role': role, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const get = (p: string, role = 'admin') => fetch(B + p, { headers: { 'x-test-role': role } });

  // §8/§9 MANUAL CAPTURE FIRST (enabled ON, scheduler OFF)
  flags.enabled = true;
  const mc = await (await post('/capture', { lotId: lotIds[0] })).json();
  assert(mc.inserted === true, '§8 capture manuelle → snapshot');
  const row = await ds.query(`SELECT * FROM mazadtn.growth_lot_temporal_snapshot WHERE lot_id=$1`, [lotIds[0]]);
  assert(row[0].snapshot_version === SNAPSHOT_VERSION && row[0].source_version && row[0].captured_at, '§9 capturedAt/version/source présents');
  console.log('OK MANUAL : capture NOW + assertions DB (quality=' + row[0].quality + ')');

  // §11 BACKDATED bloqué
  const bd = await post('/capture', { lotId: lotIds[0], capturedAt: '2025-01-01' });
  assert(bd.status === 400, '§11 backdating → 400');
  console.log('OK BACKDATED : refusé (400)');

  // §14/§16 MULTI-CYCLE (scheduler simulé : captureActiveBatch = ce qu'appelle le cron)
  flags.scheduler = true;
  const CYCLES = 6, now = Date.now();
  for (let c = 0; c < CYCLES; c++) {
    const cycleNow = now + c * 30 * MIN; // buckets distincts → snapshots frais par cycle
    const before = await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_lot_temporal_snapshot`);
    const st = Date.now();
    const res = await svc.captureActiveBatch(cycleNow);
    const dur = Date.now() - st;
    const after = await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_lot_temporal_snapshot`);
    R.cycles.push({ cycle: c, lots: res.lots, inserted: res.captured, deltaRows: after[0].n - before[0].n, durationMs: dur, latencyPerLotMs: Number((dur / Math.max(1, res.lots || 1)).toFixed(2)) });
  }
  console.log('OK MULTI-CYCLE : ' + CYCLES + ' cycles, ' + R.cycles.reduce((s: number, c: any) => s + c.inserted, 0) + ' snapshots insérés');

  // §17 IDEMPOTENCY : rejouer le cycle 2 (même nowMs) → 0 insertion
  const reNow = now + 2 * 30 * MIN;
  const reRes = await svc.captureActiveBatch(reNow);
  assert(reRes.captured === 0, '§17 rejeu même bucket → 0 nouvelle snapshot (got ' + reRes.captured + ')');
  // §18 duplicate audit
  const dup = await ds.query(`SELECT lot_id, bucket, snapshot_version, COUNT(*) n FROM mazadtn.growth_lot_temporal_snapshot GROUP BY lot_id,bucket,snapshot_version HAVING COUNT(*)>1`);
  assert(dup.length === 0, '§18 aucun doublon (lot,bucket,version)');
  R.ops.duplicates = dup.length;
  console.log('OK IDEMPOTENCE : rejeu bucket → 0 ; audit doublons → 0');

  // §20/§21 DEBOUNCE / BURST (DirtyRegistry réel)
  const reg = new DirtyRegistry();
  for (let i = 0; i < 100; i++) reg.markDirty(lotIds[1], now + i);
  assert(reg.size() === 1 && reg.dueForCapture(now + 100).length === 1, '§20 burst 100 events → 1 due');
  reg.markCaptured(lotIds[1], now + 100);
  assert(reg.dueForCapture(now + 200).length === 0, '§21 dirty cleared + debounce');
  R.ops.burstEvents = 100; R.ops.burstSnapshots = 1;
  console.log('OK BURST : 100 events → 1 snapshot agrégé (debounce)');

  // §26 COUNTER REGRESSION contrôlé (bucket distinct → la snapshot INCONSISTENT est persistée)
  const regNow = now + 10 * HOUR;
  await ds.query(`INSERT INTO mazadtn.growth_lot_temporal_snapshot (lot_id,captured_at,lot_views,bidders,bids,registrations,favorites,bucket,snapshot_version,auction_phase,quality) VALUES ($1,$2,1000,0,0,0,0,777001,$3,'ACCELERATION','COMPLETE')`, [lotIds[2], new Date(regNow - 30 * MIN).toISOString(), SNAPSHOT_VERSION]);
  await ds.query(`UPDATE mazadtn.lots SET view_count=5 WHERE id=$1`, [lotIds[2]]);
  const creg = await svc.captureLot(lotIds[2], regNow, 'MANUAL');
  assert(creg.quality === 'INCONSISTENT' && creg.inserted === true, '§26 régression compteur → INCONSISTENT persistée');
  console.log('OK REGRESSION : compteur 1000→5 détecté et persisté (INCONSISTENT)');

  // §23 DB GROWTH (mesuré)
  const snapCount = (await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_lot_temporal_snapshot`))[0].n;
  const relSize = (await ds.query(`SELECT pg_total_relation_size('mazadtn.growth_lot_temporal_snapshot')::bigint b`))[0].b;
  const avgBytes = Math.round(Number(relSize) / Math.max(1, snapCount));
  const proj = (lots: number, perDay = 48) => ({ lots, perDayRows: lots * perDay, mbPerDay: Number((lots * perDay * avgBytes / 1048576).toFixed(2)), gbPerYear: Number((lots * perDay * 365 * avgBytes / 1073741824).toFixed(2)) });
  R.growth = { snapshotCount: snapCount, totalBytes: Number(relSize), avgBytesPerSnapshot: avgBytes, projections: [proj(100), proj(500), proj(1000)] };
  console.log('OK GROWTH : ' + snapCount + ' snapshots, ' + avgBytes + ' o/snapshot ; projection 500 lots ≈ ' + R.growth.projections[1].gbPerYear + ' Go/an');

  // §40 FAIL-OPEN : échec collecteur n'impacte pas le métier
  let collectorFailed = false;
  try { await svc.captureLot(uuid('dead', 999), now, 'MANUAL'); } catch { collectorFailed = true; }
  const bizStillWorks = (await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.lots WHERE deleted_at IS NULL`))[0].n;
  assert(collectorFailed && bizStillWorks >= NLOTS, '§40 collecteur échoue mais métier OK');
  R.ops.failOpen = true;
  console.log('OK FAIL-OPEN : capture invalide échoue, requêtes métier intactes');

  // §42 RESTART IDEMPOTENCE : nouvelle instance service, rejeu même bucket → 0 dup
  const svc2 = new TemporalGrowthDataService(ds, cfg as any, { emit: () => true } as any);
  const restart = await svc2.captureActiveBatch(reNow);
  assert(restart.captured === 0, '§42 après restart, rejeu bucket → 0 dup');
  console.log('OK RESTART : reprise sans duplication');

  // §62/§63 ROLLBACK : désactivation → aucune nouvelle capture, snapshots préservés
  const beforeRollback = snapCount;
  flags.enabled = false; flags.scheduler = false;
  const rb1 = await svc.captureActiveBatch(now + 99 * HOUR);
  const afterRollback = (await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_lot_temporal_snapshot`))[0].n;
  assert((rb1 as any).skipped === 'disabled' && afterRollback === beforeRollback, '§62/§63 rollback : 0 nouvelle capture, snapshots préservés');
  console.log('OK ROLLBACK : collecteur OFF → 0 capture, ' + afterRollback + ' snapshots préservés');

  // §64 RE-ENABLE : reprise propre, pas de backfill des buckets manqués
  flags.enabled = true; flags.scheduler = true;
  const reEnableNow = now + 200 * HOUR; // bucket très postérieur
  const re = await svc.captureActiveBatch(reEnableNow);
  assert(re.captured > 0, '§64 réactivation → reprise');
  // aucun snapshot fabriqué pour la période OFF (seul le nouveau bucket)
  const gapSnaps = await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_lot_temporal_snapshot WHERE captured_at > $1 AND captured_at < $2`, [new Date(now + 100 * HOUR).toISOString(), new Date(now + 199 * HOUR).toISOString()]);
  assert(gapSnaps[0].n === 0, '§64 aucun backfill artificiel des buckets manqués');
  console.log('OK RE-ENABLE : reprise propre, aucun backfill artificiel');

  // §12 FEATURE/OUTCOME SEPARATION
  const oc = await (await post(`/lots/${endedLot}/outcome`)).json();
  assert(oc.recorded === true, '§12 outcome enregistré');
  await svc.captureLot(endedLot, now, 'MANUAL');
  const scols = (await ds.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='mazadtn' AND table_name='growth_lot_temporal_snapshot'`)).map((c: any) => c.column_name);
  assert(!scols.some((k: string) => /winner|winning|payment|commission|final_bid/i.test(k)), '§12 snapshot sans champ outcome futur');
  console.log('OK SEPARATION : outcome en table dédiée, snapshot sans label futur');

  // §13 PII SCAN (colonnes + valeurs)
  const piiCols = scols.filter((n: string) => /email|phone|first_name|last_name|full_name|address|\bip\b|visitor_id|session_id|\brib\b|token|\bmfa\b|iban|passport|\bcin\b/i.test(n));
  assert(piiCols.length === 0, '§13 aucune colonne PII (' + piiCols.join(',') + ')');
  R.ops.pii = 0;
  console.log('OK PII : 0 colonne personnelle dans les snapshots');

  // §43/§44 TIMEZONE : captured_at est timestamptz (UTC en interne)
  const tzType = await ds.query(`SELECT data_type FROM information_schema.columns WHERE table_schema='mazadtn' AND table_name='growth_lot_temporal_snapshot' AND column_name='captured_at'`);
  assert(/timestamp with time zone/i.test(tzType[0].data_type), '§43 captured_at = timestamptz (UTC)');
  R.env.capturedAtType = tzType[0].data_type;
  console.log('OK TIMEZONE : captured_at timestamptz (UTC), tz serveur=' + R.env.timezone);

  // §29 COVERAGE réel
  const cov = await svc.getCoverage(now);
  R.coverage = { status: cov.status, snapshotCount: cov.snapshotCount, lotsCovered: cov.lotsCovered, historyDays: cov.historyDays, temporalCoveragePercent: cov.temporalCoveragePercent, checkpoints: cov.checkpoints, qualityIssues: cov.qualityIssues };
  console.log('OK COVERAGE : status=' + cov.status + ', snapshots=' + cov.snapshotCount + ', lots=' + cov.lotsCovered);

  // §31/§32 ML READINESS RECOMPUTE : reste NOT_READY, pas de gaming
  const rd = await ml.assessProductionReadiness();
  assert(rd.productionMlReadiness === 'NOT_READY', '§31 readiness reste NOT_READY');
  assert(rd.temporal.snapshotCount > 0, 'temporal mesuré');
  assert(!rd.readiness.blockingIssues.some((b: string) => b.startsWith('NO_TEMPORAL_HISTORY')), 'NO_TEMPORAL_HISTORY levé');
  assert(rd.readiness.blockingIssues.some((b: string) => b.startsWith('INSUFFICIENT_SAMPLES')), '§32 volume insuffisant → pas de score artificiel');
  R.ml = { status: rd.productionMlReadiness, score: rd.readiness.score, temporal: rd.temporal, blockers: rd.readiness.blockingIssues };
  console.log('OK ML : reste NOT_READY (score ' + rd.readiness.score + '), NO_TEMPORAL_HISTORY levé, INSUFFICIENT_SAMPLES maintenu');

  // §39 NON-RÉGRESSION DONNÉES : le collecteur n'écrit QUE les tables temporelles
  const bizAfter = await ds.query(`SELECT (SELECT COUNT(*) FROM mazadtn.lots) l, (SELECT COUNT(*) FROM mazadtn.bids) b, (SELECT COUNT(*) FROM mazadtn.sales) s`);
  assert(bizAfter[0].l === bizBefore[0].l && bizAfter[0].b === bizBefore[0].b && bizAfter[0].s === bizBefore[0].s, '§39 tables métier inchangées');
  console.log('OK NON-REGRESSION : lots/bids/sales inchangés (collecteur additif isolé)');

  // §60 QUALITY RATE (mesuré en fin de validation)
  const qr = await ds.query(`SELECT quality, COUNT(*)::int n FROM mazadtn.growth_lot_temporal_snapshot GROUP BY quality`);
  R.quality = Object.fromEntries(qr.map((x: any) => [x.quality, x.n]));
  console.log('OK QUALITY : ' + JSON.stringify(R.quality));

  // §59 FAILURE RATE (les skips idempotents NE sont PAS des échecs)
  const attempted = R.cycles.reduce((s: number, c: any) => s + c.lots, 0);
  const succeeded = R.cycles.reduce((s: number, c: any) => s + c.inserted, 0);
  // Cohérence : chaque insert a soit réussi soit été proprement ignoré (deltaRows === inserted) → 0 erreur.
  const errors = R.cycles.filter((c: any) => c.deltaRows !== c.inserted).length;
  R.ops.cycles = CYCLES; R.ops.capturesAttempted = attempted; R.ops.snapshotsInserted = succeeded;
  R.ops.skippedIdempotent = attempted - succeeded;
  R.ops.errors = errors;
  R.ops.avgCycleMs = Number((R.cycles.reduce((s: number, c: any) => s + c.durationMs, 0) / CYCLES).toFixed(1));
  R.ops.failureRatePct = attempted > 0 ? Number((100 * errors / attempted).toFixed(2)) : 0;

  console.log('=== PHASE5B_REPORT ' + JSON.stringify(R) + ' ===');
  console.log('GATE_PHASE5B_PREPROD_PASS');
  await app.close(); await ds.destroy(); process.exit(0);
})().catch((e) => { console.error('PHASE5B_FAIL:', e.message); process.exit(1); });
