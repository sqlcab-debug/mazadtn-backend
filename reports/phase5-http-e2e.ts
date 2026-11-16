/* Phase 5 GATE — HTTP E2E réel (TemporalCollectionController + RBAC + TemporalGrowthDataService
 * + MLReadinessService + PG WSL). COLLECTE/MESURE only. 0 appel externe, 0 dépense, 0 ML.
 * Prouve : idempotence DDL 2×, AS-OF, delta, régression compteur, outcome séparé, backdating
 * bloqué, PII=0, readiness reste NOT_READY (§37), RBAC. */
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
import { SNAPSHOT_VERSION } from '../src/modules/temporal-collection/temporal.constants';

function assert(c: any, m: string) { if (!c) throw new Error('ASSERT FAIL: ' + m); }
const ADMIN = 'dddd0000-0000-0000-0000-00000000000a';
const uuid = (p: string) => (p + '0000000000000000000000000000000000').slice(0, 8) + '-0000-0000-0000-000000000001';
const HOUR = 3600000;

(async () => {
  const ds = new DataSource({ type: 'postgres', host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5433), username: 'postgres', password: 'test', database: 'mazadtn_test', synchronize: false, entities: [], logging: false });
  await ds.initialize();
  await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');

  // §62 IDEMPOTENCE : DDL temporel appliqué 2×, 0 erreur.
  for (let pass = 1; pass <= 2; pass++) for (const s of [...TEMPORAL_COLLECTION_STATEMENTS, ...ML_READINESS_STATEMENTS]) await ds.query(s.sql);
  console.log('OK DDL : ' + TEMPORAL_COLLECTION_STATEMENTS.length + ' statements temporels appliqués 2× sans erreur (idempotent)');

  // Tables métier minimales.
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

  // Lot actif (à venir) + lot clos (pour outcome).
  const activeLot = uuid('aaaa1111'), activeSale = uuid('5a1e1111');
  const endedLot = uuid('bbbb2222'), endedSale = uuid('5a1e2222');
  await ds.query(`INSERT INTO mazadtn.sales VALUES ($1, NOW()+INTERVAL '2 day', NOW()+INTERVAL '3 day','upcoming',NULL) ON CONFLICT DO NOTHING`, [activeSale]);
  await ds.query(`INSERT INTO mazadtn.lots (id,title,description,category_id,seller_id,location_governorate,starting_price,view_count,bid_count,status,sale_id) VALUES ($1,'JCB 2004',$2,$3,$4,'Sfax',15000,120,6,'active',$5) ON CONFLICT DO NOTHING`, [activeLot, desc, CAT, SEL, activeSale]);
  await ds.query(`INSERT INTO mazadtn.sales VALUES ($1, NOW()-INTERVAL '10 day', NOW()-INTERVAL '9 day','closed',NULL) ON CONFLICT DO NOTHING`, [endedSale]);
  await ds.query(`INSERT INTO mazadtn.lots (id,title,description,category_id,seller_id,location_governorate,starting_price,view_count,bid_count,status,sale_id) VALUES ($1,'Lot clos',$2,$3,$4,'Sfax',9000,300,4,'sold',$5) ON CONFLICT DO NOTHING`, [endedLot, desc, CAT, SEL, endedSale]);
  await ds.query(`INSERT INTO mazadtn.bids (lot_id, bidder_user_id) VALUES ($1,$2),($1,$3)`, [endedLot, uuid('b1'), uuid('b2')]);

  let temporalEnabled = true;
  const cfg: any = {
    isEnabled: async () => true,
    isTemporalCollectionEnabled: async () => temporalEnabled,
    isTemporalSchedulerEnabled: async () => false, isTemporalEventDrivenEnabled: async () => false, isTemporalBackfillEnabled: async () => false,
    isMlTrainingEnabled: async () => false,
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [TemporalCollectionController],
    providers: [
      TemporalGrowthDataService, MLReadinessService,
      { provide: getDataSourceToken(), useValue: ds }, { provide: DataSource, useValue: ds },
      { provide: GrowthConfigService, useValue: cfg }, { provide: EventEmitter2, useValue: { emit: () => true } },
    ],
  }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: any) => { const r = c.switchToHttp().getRequest(); r.user = { sub: ADMIN, role: r.headers['x-test-role'] || 'admin' }; return true; } }).compile();
  const app = moduleRef.createNestApplication();
  await app.init(); await app.listen(3998, '127.0.0.1');
  const svc = app.get(TemporalGrowthDataService);
  const ml = app.get(MLReadinessService);
  const B = 'http://127.0.0.1:3998/admin/growth/data-collection';
  const get = (p: string, role = 'admin') => fetch(B + p, { headers: { 'x-test-role': role } });
  const post = (p: string, body: any = {}, role = 'admin') => fetch(B + p, { method: 'POST', headers: { 'x-test-role': role, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  // A — capture manuelle NOW + idempotence (§78/§84/§61)
  let r = await (await post('/capture', { lotId: activeLot })).json();
  assert(r.inserted === true, 'A capture initiale insérée');
  const again = await (await post('/capture', { lotId: activeLot })).json();
  assert(again.inserted === false, 'A même bucket → une seule snapshot logique (idempotent)');
  console.log('OK A : capture NOW + idempotence (2ᵉ capture même bucket ignorée)');

  // AS-OF / delta (§78) via historique direct (deux instants distincts)
  const now = Date.now();
  await ds.query(`INSERT INTO mazadtn.growth_lot_temporal_snapshot (lot_id,captured_at,lot_views,bidders,bids,registrations,favorites,bucket,snapshot_version,auction_phase,quality) VALUES ($1,$2,10,0,0,0,0,90001,$3,'ACCELERATION','COMPLETE')`, [activeLot, new Date(now - 4 * HOUR).toISOString(), SNAPSHOT_VERSION]);
  await ds.query(`INSERT INTO mazadtn.growth_lot_temporal_snapshot (lot_id,captured_at,lot_views,bidders,bids,registrations,favorites,bucket,snapshot_version,auction_phase,quality) VALUES ($1,$2,25,0,0,0,0,90002,$3,'ACCELERATION','COMPLETE')`, [activeLot, new Date(now - 2 * HOUR).toISOString(), SNAPSHOT_VERSION]);
  const asof3 = await svc.getSnapshotAsOf(activeLot, now - 3 * HOUR);
  const asof1 = await svc.getSnapshotAsOf(activeLot, now - 1 * HOUR);
  assert(Number(asof3.lot_views) === 10, 'AS-OF -3h → 10 (jamais 25/valeur présente)');
  assert(Number(asof1.lot_views) === 25, 'AS-OF -1h → 25');
  console.log('OK B : AS-OF strict (−3h=10, −1h=25) + delta=15 disponible');

  // C — régression compteur (§82) : prev=100, lot.view_count baisse → INCONSISTENT
  await ds.query(`INSERT INTO mazadtn.growth_lot_temporal_snapshot (lot_id,captured_at,lot_views,bidders,bids,registrations,favorites,bucket,snapshot_version,auction_phase,quality) VALUES ($1,$2,1000,0,0,0,0,90003,$3,'ACCELERATION','COMPLETE')`, [activeLot, new Date(now - 90 * 60000).toISOString(), SNAPSHOT_VERSION]);
  await ds.query(`UPDATE mazadtn.lots SET view_count=90 WHERE id=$1`, [activeLot]);
  const capReg = await svc.captureLot(activeLot, now, 'MANUAL');
  assert(capReg.quality === 'INCONSISTENT', 'C régression compteur → INCONSISTENT (got ' + capReg.quality + ')');
  console.log('OK C : régression compteur détectée (INCONSISTENT, pas de delta négatif silencieux)');

  // D — outcome séparé (§79/§67) : recordOutcome pour lot clos ; snapshot reste sans label futur
  const oc = await (await post(`/lots/${endedLot}/outcome`)).json();
  assert(oc.recorded === true && oc.hadBidder === true, 'D outcome enregistré (hadBidder)');
  await svc.captureLot(endedLot, now, 'MANUAL'); // snapshot du lot clos
  const hist = await svc.getHistory(endedLot);
  const keys = hist.length ? Object.keys(hist[0]) : [];
  assert(!keys.some((k) => /winner|winning|payment|commission|final/i.test(k)), 'D snapshot SANS champ outcome futur');
  const ocRow = await ds.query(`SELECT * FROM mazadtn.growth_lot_outcome WHERE lot_id=$1`, [endedLot]);
  assert(ocRow.length === 1, 'D outcome dans table SÉPARÉE');
  console.log('OK D : feature/outcome séparés (outcome en table dédiée, snapshot sans label futur)');

  // E — backdating bloqué (§80/§65)
  const bd1 = await post('/capture', { lotId: activeLot, capturedAt: '2025-01-01' });
  assert(bd1.status === 400, 'E backdating capturedAt → 400 (got ' + bd1.status + ')');
  const bd2 = await post('/capture', { lotId: activeLot, date: '2025-01-01' });
  assert(bd2.status === 400, 'E backdating date → 400');
  console.log('OK E : backdating refusé (400)');

  // F — PII scan (§66) : colonnes du snapshot sans PII
  const cols = await ds.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='mazadtn' AND table_name='growth_lot_temporal_snapshot'`);
  // Identifiants personnels réels (bornés) — pas les agrégats (unique_visitors, attribution_quality sont OK).
  const pii = cols.map((c: any) => c.column_name).filter((n: string) => /email|phone|first_name|last_name|full_name|address|\bip\b|visitor_id|session_id|\brib\b|token|\bmfa\b|iban|passport|\bcin\b/i.test(n));
  assert(pii.length === 0, 'F aucune colonne PII (got ' + pii.join(',') + ')');
  console.log('OK F : PII = 0 dans les snapshots');

  // G — status + coverage (§63)
  const st = await (await get('/status')).json();
  assert(st.snapshotCount > 0 && ['COLLECTING', 'PARTIAL'].includes(st.status), 'G status COLLECTING/PARTIAL (got ' + st.status + ')');
  console.log('OK G : status=' + st.status + ' (' + st.snapshotCount + ' snapshots), historyDays=' + st.historyDays);

  // H — ML readiness reste NOT_READY malgré quelques snapshots (§37/§68) ; NO_TEMPORAL_HISTORY levé
  const rd = await ml.assessProductionReadiness();
  assert(rd.productionMlReadiness === 'NOT_READY', 'H readiness reste NOT_READY (§37)');
  assert(rd.temporal.snapshotCount > 0, 'H temporal.snapshotCount mesuré');
  assert(!rd.readiness.blockingIssues.some((b: string) => b.startsWith('NO_TEMPORAL_HISTORY')), 'H NO_TEMPORAL_HISTORY levé (snapshots existent)');
  assert(rd.readiness.blockingIssues.some((b: string) => b.startsWith('INSUFFICIENT_SAMPLES')), 'H reste bloqué par volume (pas de readiness artificielle)');
  console.log('OK H : readiness reste NOT_READY (NO_TEMPORAL_HISTORY levé, volume insuffisant → pas de score artificiel)');

  // RBAC (§64)
  const rb = await get('/status', 'buyer');
  assert(rb.status === 403, 'RBAC buyer → 403 (got ' + rb.status + ')');
  console.log('OK RBAC : buyer → 403');

  console.log('GATE_PHASE5_HTTP_E2E_PASS');
  await app.close(); await ds.destroy(); process.exit(0);
})().catch((e) => { console.error('PHASE5_HTTP_E2E_FAIL:', e.message); process.exit(1); });
