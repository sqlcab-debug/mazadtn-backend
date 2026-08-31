/* Phase 3 GATE 5 — HTTP E2E NestJS réel (DecisionEngineController + DTO + RBAC +
 * DecisionEngineService + CampaignManagerService + PG WSL). Recommandation only,
 * 0 appel externe, 0 dépense, proposition → DRAFT uniquement. */
import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DecisionEngineController } from '../src/modules/decision-engine/decision-engine.controller';
import { DecisionEngineService } from '../src/modules/decision-engine/decision-engine.service';
import { CampaignManagerService } from '../src/modules/campaign-manager/campaign-manager.service';
import { GrowthConfigService } from '../src/modules/growth-foundations/config/growth-config.service';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard';
import { DECISION_ENGINE_STATEMENTS } from '../src/database/migrations/decision-engine.ddl';
import { CAMPAIGN_MANAGER_STATEMENTS } from '../src/database/migrations/campaign-manager.ddl';
import { MARKETING_AI_STATEMENTS } from '../src/database/migrations/marketing-ai.ddl';

function assert(c: any, m: string) { if (!c) throw new Error('ASSERT FAIL: ' + m); }
const ADMIN = 'dddd0000-0000-0000-0000-00000000000a';
const now = Date.now();
const uuid = (p: string) => (p + '0000000000000000000000000000000000').slice(0, 8) + '-0000-0000-0000-000000000001';

(async () => {
  const ds = new DataSource({ type: 'postgres', host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5433), username: 'postgres', password: 'test', database: 'mazadtn_test', synchronize: false, entities: [], logging: false });
  await ds.initialize();
  await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');
  for (const s of [...MARKETING_AI_STATEMENTS, ...CAMPAIGN_MANAGER_STATEMENTS, ...DECISION_ENGINE_STATEMENTS]) await ds.query(s.sql);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.categories (id UUID PRIMARY KEY, name_fr TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sellers (id UUID PRIMARY KEY, seller_type TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sales (id UUID PRIMARY KEY, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, status TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lots (id UUID PRIMARY KEY, title TEXT, description TEXT, category_id UUID, seller_id UUID, location_city TEXT, location_governorate TEXT, starting_price NUMERIC, reserve_price NUMERIC, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, view_count INT DEFAULT 0, bid_count INT DEFAULT 0, status TEXT, sale_id UUID, updated_at TIMESTAMPTZ DEFAULT NOW(), deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_photos (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_favorites (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.bids (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, bidder_user_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sale_registrations (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), sale_id UUID)`);
  const CAT = uuid('cccccccc'); const SEL = uuid('eeeeeeee');
  await ds.query(`INSERT INTO mazadtn.categories VALUES ($1,'Engins BTP') ON CONFLICT DO NOTHING`, [CAT]);
  await ds.query(`INSERT INTO mazadtn.sellers VALUES ($1,'pro') ON CONFLICT DO NOTHING`, [SEL]);
  const longDesc = 'Chariot telescopique JCB TLT35, bon etat, disponible aux encheres. '.repeat(4);

  async function seedLot(key: string, opts: { desc: string; photos: number; price: number | null; views: number; regs: number; bidders: number; startInMs: number }) {
    const lotId = uuid(key); const saleId = uuid('5a1e' + key);
    await ds.query(`INSERT INTO mazadtn.sales VALUES ($1,$2,$3,'upcoming') ON CONFLICT DO NOTHING`, [saleId, new Date(now + opts.startInMs).toISOString(), new Date(now + opts.startInMs + 86400000).toISOString()]);
    await ds.query(`INSERT INTO mazadtn.lots (id,title,description,category_id,seller_id,location_governorate,starting_price,view_count,bid_count,status,sale_id) VALUES ($1,'JCB TLT35 2004',$2,$3,$4,'Sfax',$5,$6,$7,'active',$8) ON CONFLICT DO NOTHING`,
      [lotId, opts.desc, CAT, SEL, opts.price, opts.views, opts.bidders * 3, saleId]);
    for (let i = 0; i < opts.photos; i++) await ds.query(`INSERT INTO mazadtn.lot_photos (lot_id) VALUES ($1)`, [lotId]);
    for (let i = 0; i < opts.regs; i++) await ds.query(`INSERT INTO mazadtn.sale_registrations (sale_id) VALUES ($1)`, [saleId]);
    for (let i = 0; i < opts.bidders; i++) await ds.query(`INSERT INTO mazadtn.bids (lot_id,bidder_user_id) VALUES ($1,$2)`, [lotId, (i.toString(16).padStart(8, '0')) + '-0000-0000-0000-000000000009']);
    return lotId;
  }
  const lotHealthy = await seedLot('aaaa1111', { desc: longDesc, photos: 5, price: 15000, views: 500, regs: 50, bidders: 25, startInMs: 2 * 86400000 });
  const lotHighPrio = await seedLot('bbbb2222', { desc: longDesc, photos: 5, price: 15000, views: 25, regs: 0, bidders: 0, startInMs: 2 * 86400000 });
  const lotContent = await seedLot('cccc3333', { desc: 'court', photos: 0, price: null, views: 50, regs: 5, bidders: 0, startInMs: 5 * 86400000 });
  const lotRegGap = await seedLot('dddd4444', { desc: longDesc, photos: 5, price: 15000, views: 1000, regs: 5, bidders: 0, startInMs: 5 * 86400000 });
  const lotLowSample = await seedLot('eeee5555', { desc: longDesc, photos: 5, price: 15000, views: 2, regs: 0, bidders: 0, startInMs: 5 * 86400000 });


  const cfg: any = {
    isDecisionEngineEnabled: async () => true, isDecisionShadowMode: async () => true,
    isDecisionAlertsEnabled: async () => true, isDecisionProposalsEnabled: async () => true,
    isDecisionAutoExecutionEnabled: async () => false,
    isCampaignsEnabled: async () => true, isCampaignBudgetGuardEnabled: async () => true,
    isCampaignDryRunEnabled: async () => true, isCampaignExternalExecutionEnabled: async () => false,
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [DecisionEngineController],
    providers: [
      DecisionEngineService, CampaignManagerService,
      { provide: getDataSourceToken(), useValue: ds }, { provide: DataSource, useValue: ds },
      { provide: GrowthConfigService, useValue: cfg }, { provide: EventEmitter2, useValue: { emit: () => true } },
    ],
  }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: any) => { const r = c.switchToHttp().getRequest(); r.user = { sub: ADMIN, role: r.headers['x-test-role'] || 'admin' }; return true; } }).compile();
  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true, enableImplicitConversion: true }));
  await app.init();
  await app.listen(3996, '127.0.0.1');
  const B = 'http://127.0.0.1:3996/admin/growth/decisions';
  const post = (p: string, role = 'admin') => fetch(B + p, { method: 'POST', headers: { 'x-test-role': role, 'Content-Type': 'application/json' }, body: '{}' });
  const get = (p: string) => fetch(B + p, { headers: { 'x-test-role': 'admin' } });
  const rec = async (lot: string) => (await (await post(`/lots/${lot}/recompute`)).json());

  // A — healthy → NO_ACTION, priorité faible, shadow
  let r = await rec(lotHealthy);
  assert(r.recommendations[0].type === 'NO_ACTION', 'A healthy → NO_ACTION (got ' + r.recommendations[0].type + ')');
  assert(r.shadow === true, 'A shadow=true');
  console.log('OK A : healthy → NO_ACTION, shadow');
  // B — high priority → CREATE_CAMPAIGN + channels + budget
  r = await rec(lotHighPrio);
  assert(r.recommendations.some((x: any) => x.type === 'CREATE_CAMPAIGN'), 'B → CREATE_CAMPAIGN (got ' + JSON.stringify(r.recommendations.map((x: any) => x.type)) + ')');
  assert(Array.isArray(r.channels) && r.channels[0].channel === 'linkedin', 'B channels (pro → linkedin)');
  console.log('OK B : high priority → CREATE_CAMPAIGN + channels');
  // C — content first
  r = await rec(lotContent);
  assert(r.recommendations.some((x: any) => x.type === 'IMPROVE_LOT_CONTENT'), 'C → IMPROVE_LOT_CONTENT');
  assert(!r.recommendations.some((x: any) => x.type === 'CREATE_CAMPAIGN'), 'C pas CREATE_CAMPAIGN en priorité');
  console.log('OK C : content first → IMPROVE_LOT_CONTENT');
  // D — registration gap
  r = await rec(lotRegGap);
  assert(r.recommendations.some((x: any) => x.reasonCode === 'REGISTRATION_GAP'), 'D → REGISTRATION_GAP');
  console.log('OK D : funnel → REGISTRATION_GAP');
  // E — low sample → WAIT + confidence non HIGH
  r = await rec(lotLowSample);
  assert(r.recommendations[0].type === 'WAIT_FOR_MORE_DATA', 'E → WAIT_FOR_MORE_DATA');
  assert(r.confidence !== 'HIGH', 'E confidence non HIGH');
  console.log('OK E : low sample → WAIT_FOR_MORE_DATA');
  // F — proposal → campaign DRAFT
  const recRow = await ds.query(`SELECT id FROM mazadtn.growth_decision_recommendation WHERE entity_id=$1 AND type='CREATE_CAMPAIGN' LIMIT 1`, [lotHighPrio]);
  r = await (await post(`/recommendations/${recRow[0].id}/create-campaign-draft`)).json();
  assert(r.campaignId && r.status === 'DRAFT' && r.approved === false && r.published === false && r.scheduled === false, 'F → campagne DRAFT (non approuvée/planifiée/publiée)');
  const plan = await ds.query(`SELECT status FROM mazadtn.growth_campaign_plan WHERE id=$1`, [r.campaignId]);
  assert(plan[0].status === 'DRAFT', 'F plan persisté en DRAFT');
  console.log('OK F : proposition → campagne DRAFT (0 dépense)');
  // G — repeated/dedup alerts table exists (no external), dismiss
  r = await (await post(`/recommendations/${recRow[0].id}/dismiss`)).json();
  // déjà APPLIED → dismiss renvoie DISMISSED status update (idempotent)
  assert(r.status === 'DISMISSED', 'G dismiss OK');
  console.log('OK G : dismiss recommandation');
  // H — shadow : snapshot shadow=true persisté
  const snap = await ds.query(`SELECT shadow, engine_version, input_fingerprint FROM mazadtn.growth_decision_snapshot WHERE entity_id=$1 LIMIT 1`, [lotHealthy]);
  assert(snap[0].shadow === true && snap[0].engine_version === 'RULES_V1' && snap[0].input_fingerprint, 'H snapshot shadow/version/fingerprint');
  console.log('OK H : shadow snapshot persisté (version + fingerprint)');
  // RBAC buyer → 403
  const rb = await post(`/lots/${lotHealthy}/recompute`, 'buyer');
  assert(rb.status === 403, 'RBAC buyer → 403 (got ' + rb.status + ')');
  console.log('OK RBAC : buyer 403');
  // list
  const lst = await (await get('')).json();
  assert(Array.isArray(lst) && lst.length >= 5, 'list ≥5 décisions');

  console.log('GATE5_HTTP_E2E_PASS');
  await app.close(); await ds.destroy(); process.exit(0);
})().catch((e) => { console.error('PHASE3_HTTP_E2E_FAIL:', e.message); process.exit(1); });
