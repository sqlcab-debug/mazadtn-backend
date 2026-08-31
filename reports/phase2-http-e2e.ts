/* Phase 2 GATE 4 — HTTP E2E NestJS réel (CampaignManagerController + DTO + RBAC +
 * CampaignManagerService + PG WSL). DRY-RUN only, 0 appel externe, 0 dépense. */
import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CampaignManagerController } from '../src/modules/campaign-manager/campaign-manager.controller';
import { CampaignManagerService } from '../src/modules/campaign-manager/campaign-manager.service';
import { GrowthConfigService } from '../src/modules/growth-foundations/config/growth-config.service';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard';
import { CAMPAIGN_MANAGER_STATEMENTS } from '../src/database/migrations/campaign-manager.ddl';
import { MARKETING_AI_STATEMENTS } from '../src/database/migrations/marketing-ai.ddl';
import { MARKETING_ATTRIBUTION_STATEMENTS } from '../src/database/migrations/marketing-attribution.ddl';

function assert(c: any, m: string) { if (!c) throw new Error('ASSERT FAIL: ' + m); }
const SALE = 'aabb0000-0000-0000-0000-000000000001';
const SALE2H = 'aabb0000-0000-0000-0000-000000000002';
const LOT = 'ccdd0000-0000-0000-0000-000000000001';
const ADMIN = 'ffff0000-0000-0000-0000-00000000000a';
const DRAFT_OK = '11110000-0000-0000-0000-0000000000a1';
const DRAFT_REJ = '11110000-0000-0000-0000-0000000000a2';

(async () => {
  const ds = new DataSource({ type: 'postgres', host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5433), username: 'postgres', password: 'test', database: 'mazadtn_test', synchronize: false, entities: [], logging: false });
  await ds.initialize();
  await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');
  for (const s of [...MARKETING_ATTRIBUTION_STATEMENTS, ...MARKETING_AI_STATEMENTS, ...CAMPAIGN_MANAGER_STATEMENTS]) await ds.query(s.sql);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sales (id UUID PRIMARY KEY, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, status TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lots (id UUID PRIMARY KEY, view_count INT DEFAULT 0, bid_count INT DEFAULT 0, status TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.bids (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, bidder_user_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.growth_tracking_events (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), event_type TEXT, user_id UUID, destination TEXT, payload JSONB, consent_ok BOOLEAN DEFAULT false, shadow BOOLEAN DEFAULT true, status TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
  const now = Date.now();
  await ds.query(`INSERT INTO mazadtn.sales VALUES ($1,$2,$3,'upcoming') ON CONFLICT DO NOTHING`, [SALE, new Date(now + 10 * 86400000).toISOString(), new Date(now + 11 * 86400000).toISOString()]);
  await ds.query(`INSERT INTO mazadtn.sales VALUES ($1,$2,$3,'upcoming') ON CONFLICT DO NOTHING`, [SALE2H, new Date(now + 2 * 3600000).toISOString(), new Date(now + 3 * 3600000).toISOString()]);
  await ds.query(`INSERT INTO mazadtn.lots (id,view_count,bid_count,status) VALUES ($1,120,4,'active') ON CONFLICT DO NOTHING`, [LOT]);
  for (let i = 0; i < 3; i++) await ds.query(`INSERT INTO mazadtn.bids (lot_id,bidder_user_id) VALUES ($1,$2)`, [LOT, '00000000-0000-0000-0000-00000000000' + i]);
  await ds.query(`INSERT INTO mazadtn.growth_marketing_content_draft (id,lot_id,channel,language,variant,content,status,created_by) VALUES ($1,$2,'facebook','fr','A',$3::jsonb,'APPROVED',$4) ON CONFLICT DO NOTHING`, [DRAFT_OK, LOT, JSON.stringify({ fields: { headline: 'JCB aux enchères', cta: 'Enchérir' } }), ADMIN]);
  await ds.query(`INSERT INTO mazadtn.growth_marketing_content_draft (id,lot_id,channel,language,variant,content,status,created_by) VALUES ($1,$2,'linkedin','fr','A',$3::jsonb,'REJECTED',$4) ON CONFLICT DO NOTHING`, [DRAFT_REJ, LOT, JSON.stringify({ fields: {} }), ADMIN]);

  const cfg: any = {
    isCampaignsEnabled: async () => true, isCampaignDryRunEnabled: async () => true,
    isCampaignExternalExecutionEnabled: async () => false, isCampaignBudgetGuardEnabled: async () => true,
    isCampaignSchedulingEnabled: async () => true,
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [CampaignManagerController],
    providers: [
      CampaignManagerService,
      { provide: getDataSourceToken(), useValue: ds }, { provide: DataSource, useValue: ds },
      { provide: GrowthConfigService, useValue: cfg }, { provide: EventEmitter2, useValue: { emit: () => true } },
    ],
  }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: any) => { const r = c.switchToHttp().getRequest(); r.user = { sub: ADMIN, role: r.headers['x-test-role'] || 'admin' }; return true; } }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true, enableImplicitConversion: true }));
  await app.init();
  await app.listen(3997, '127.0.0.1');
  const base = 'http://127.0.0.1:3997/admin/growth/campaigns';
  const post = (p: string, body: any, role = 'admin') => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-role': role }, body: JSON.stringify(body || {}) });
  const get = (p: string) => fetch(base + p, { headers: { 'x-test-role': 'admin' } });

  // Scénario A — création → lots → créatif APPROVED → audience → budget 500 → schedule → approve → dry-run
  let r = await post('', { name: 'Campagne JCB', saleId: SALE, objective: 'BIDDERS' }); let j = await r.json();
  const id = j.id; assert(r.status < 300 && id, 'create OK');
  r = await post(`/${id}/lots`, { lotIds: [LOT] }); assert(r.status < 300, 'lots OK');
  r = await post(`/${id}/creatives`, { draftIds: [DRAFT_OK] }); assert(r.status < 300, 'creative APPROVED OK');
  r = await post(`/${id}/audience`, { definition: { country: 'TN', segments: ['BTP'] } }); assert(r.status < 300, 'audience OK');
  r = await post(`/${id}/budget`, { totalBudgetTnd: 500, dailyBudgetTnd: 50, startAt: new Date(now + 9 * 86400000).toISOString(), endAt: new Date(now + 11 * 86400000).toISOString() }); j = await r.json();
  assert(r.status < 300 && j.valid, 'budget 500 valide');
  r = await post(`/${id}/schedule`, {}); j = await r.json();
  assert(r.status < 300 && j.steps.some((s: any) => !s.skipped), 'schedule a des étapes futures');
  r = await post(`/${id}/submit`, {}); assert(r.status < 300, 'submit');
  r = await post(`/${id}/approve`, {}); j = await r.json(); assert(r.status < 300 && j.status === 'APPROVED', 'approve');
  r = await post(`/${id}/dry-run`, {}); j = await r.json();
  assert(r.status < 300 && j.validation.valid === true, 'dry-run valide');
  assert(j.wouldSpendTnd === 0, 'wouldSpendTnd=0');
  console.log('OK Scénario A : create→lots→creative→audience→budget→schedule→approve→dry-run (spend 0)');

  // Scénario B — créatif REJECTED refusé
  r = await post('', { name: 'C2', saleId: SALE }); const id2 = (await r.json()).id;
  r = await post(`/${id2}/creatives`, { draftIds: [DRAFT_REJ] });
  assert(r.status === 400, 'creative REJECTED → 400 (got ' + r.status + ')');
  console.log('OK Scénario B : créatif REJECTED bloqué');

  // Scénario C — budget guard rejette 999999999
  r = await post(`/${id2}/budget`, { totalBudgetTnd: 999999999 });
  assert(r.status === 400, 'budget énorme → 400');
  console.log('OK Scénario C : budget guard rejette');

  // Scénario D — vente dans 2h → J-7/J-3/J-1 skipped
  r = await post('', { name: 'C3', saleId: SALE2H }); const id3 = (await r.json()).id;
  r = await post(`/${id3}/schedule`, {}); j = await r.json();
  const skipped = j.steps.filter((s: any) => s.skipped).map((s: any) => s.phase);
  assert(['J-7', 'J-3', 'J-1'].every((p) => skipped.includes(p)), 'J-7/J-3/J-1 skipped');
  assert(j.steps.every((s: any) => s.skipped || Date.parse(s.runAt) >= now - 60000), 'aucune étape dans le passé');
  console.log('OK Scénario D : phases passées skipped, aucune planification passée');

  // Scénario F — publish bloqué
  r = await post(`/${id}/publish`, {});
  assert(r.status === 403, 'publish → 403 (got ' + r.status + ')');
  console.log('OK Scénario F : publish bloqué (EXTERNAL_EXECUTION_DISABLED)');

  // RBAC buyer → 403
  r = await post('', { name: 'x' }, 'buyer');
  assert(r.status === 403, 'RBAC buyer → 403');
  console.log('OK RBAC : buyer 403');

  // Scénario G — performance : provider N/A
  r = await get(`/${id}/performance`); j = await r.json();
  assert(j.impressions === 'N/A' && j.spendTnd === 'N/A' && j.roas === 'N/A', 'provider metrics N/A');
  assert(typeof j.lotViews === 'number', 'métriques internes numériques');
  console.log('OK Scénario G : performance provider=N/A, internes réelles');

  // DB assertions
  const plan = await ds.query(`SELECT status, total_budget_tnd, currency, dry_run FROM mazadtn.growth_campaign_plan WHERE id=$1`, [id]);
  assert(plan[0].status === 'DRY_RUN_EXECUTED' && Number(plan[0].total_budget_tnd) === 500 && plan[0].currency === 'TND' && plan[0].dry_run === true, 'plan persisté (DRY_RUN_EXECUTED, 500 TND, dry_run)');
  const execs = await ds.query(`SELECT mode, status FROM mazadtn.growth_campaign_plan_execution WHERE plan_id=$1`, [id]);
  assert(execs.length >= 1 && execs[0].mode === 'DRY_RUN', 'exécution DRY_RUN persistée');
  const cre = await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_campaign_plan_creative WHERE plan_id=$1`, [id]);
  assert(cre[0].n === 1, 'relation créatif persistée');
  const aud = await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_campaign_plan_audit WHERE plan_id=$1`, [id]);
  assert(aud[0].n >= 3, 'audit trail présent');
  console.log('OK DB assertions : plan/exec/creative/audit persistés');

  console.log('GATE4_HTTP_E2E_PASS');
  await app.close(); await ds.destroy(); process.exit(0);
})().catch((e) => { console.error('PHASE2_HTTP_E2E_FAIL:', e.message); process.exit(1); });
