/* Phase 1 GATE 3 — HTTP E2E NestJS réel (MarketingContentController + DTO + RBAC réel +
 * MockAIProvider + Postgres WSL). Aucun appel externe. */
import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MarketingContentController } from '../src/modules/marketing-content/marketing-content.controller';
import { MarketingContentService } from '../src/modules/marketing-content/marketing-content.service';
import { MockAiProvider } from '../src/modules/ai-provider/mock-ai-provider';
import { AI_PROVIDER } from '../src/modules/ai-provider/ai-provider.types';
import { GrowthConfigService } from '../src/modules/growth-foundations/config/growth-config.service';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard';
import { MARKETING_AI_STATEMENTS } from '../src/database/migrations/marketing-ai.ddl';

function assert(c: any, m: string) { if (!c) throw new Error('ASSERT FAIL: ' + m); }
const LOT = '88888888-8888-8888-8888-888888888888';
const ADMIN = '99999999-9999-9999-9999-999999999999';

(async () => {
  const ds = new DataSource({ type: 'postgres', host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5433), username: 'postgres', password: 'test', database: 'mazadtn_test', synchronize: false, entities: [], logging: false });
  await ds.initialize();
  // Tables IA + tables métier minimales + seed d'un lot complet.
  await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');
  for (const s of MARKETING_AI_STATEMENTS) await ds.query(s.sql);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.categories (id UUID PRIMARY KEY, name_fr TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sellers (id UUID PRIMARY KEY, seller_type TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lots (id UUID PRIMARY KEY, title TEXT, description TEXT, category_id UUID, seller_id UUID, location_city TEXT, location_governorate TEXT, starting_price NUMERIC, reserve_price NUMERIC, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, view_count INT DEFAULT 0, bid_count INT DEFAULT 0, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_photos (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_favorites (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.bids (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, bidder_user_id UUID)`);
  const CAT = '00000000-0000-0000-0000-0000000000c1';
  const SEL = '00000000-0000-0000-0000-0000000000e1';
  await ds.query(`INSERT INTO mazadtn.categories (id,name_fr) VALUES ($1,'Engins BTP') ON CONFLICT DO NOTHING`, [CAT]);
  await ds.query(`INSERT INTO mazadtn.sellers (id,seller_type) VALUES ($1,'pro') ON CONFLICT DO NOTHING`, [SEL]);
  await ds.query(`INSERT INTO mazadtn.lots (id,title,description,category_id,seller_id,location_governorate,starting_price,reserve_price,ends_at,view_count,bid_count)
    VALUES ($1,'JCB TLT35 chariot télescopique',$2,$3,$4,'Sfax',15000,20000,'2099-01-01',120,4) ON CONFLICT (id) DO NOTHING`,
    [LOT, 'Chariot télescopique JCB TLT35, '.repeat(12), CAT, SEL]);
  for (let i = 0; i < 5; i++) await ds.query(`INSERT INTO mazadtn.lot_photos (lot_id) VALUES ($1)`, [LOT]);
  for (let i = 0; i < 3; i++) await ds.query(`INSERT INTO mazadtn.bids (lot_id,bidder_user_id) VALUES ($1,$2)`, [LOT, '00000000-0000-0000-0000-00000000000' + i]);

  const cfg: any = { isAiEnabled: async () => true, isAiMarketingContentEnabled: async () => true, isAiReadinessEnabled: async () => true };
  const moduleRef = await Test.createTestingModule({
    controllers: [MarketingContentController],
    providers: [
      MarketingContentService, MockAiProvider,
      { provide: AI_PROVIDER, useExisting: MockAiProvider },
      { provide: getDataSourceToken(), useValue: ds },
      { provide: DataSource, useValue: ds },
      { provide: GrowthConfigService, useValue: cfg },
      { provide: EventEmitter2, useValue: { emit: () => true } },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({ canActivate: (c: any) => { const r = c.switchToHttp().getRequest(); r.user = { sub: ADMIN, role: r.headers['x-test-role'] || 'admin' }; return true; } })
    .compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true, enableImplicitConversion: true }));
  await app.init();
  await app.listen(3998, '127.0.0.1');
  const base = 'http://127.0.0.1:3998';
  const post = (p: string, body: any, role = 'admin') => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-role': role }, body: JSON.stringify(body) });
  const get = (p: string) => fetch(base + p, { headers: { 'x-test-role': 'admin' } });

  // Scénario A — analyse + content FB/LinkedIn FR + approve
  let r = await post(`/admin/growth/ai/lots/${LOT}/analyze`, { language: 'fr' });
  let j = await r.json();
  assert(r.status < 300 && j.status === 'OK', 'analyze 2xx OK');
  assert(Array.isArray(j.analysis.sellingPoints), 'analyse structurée');
  assert(!JSON.stringify(j.analysis).match(/2006|garantie|certification/i), 'anti-hallucination (analyse)');

  r = await post(`/admin/growth/ai/lots/${LOT}/content`, { channels: ['facebook', 'linkedin'], language: 'fr', variants: 2 });
  j = await r.json();
  assert(r.status < 300 && j.drafts.length === 4, 'content : 2 canaux x 2 variantes = 4 drafts (got ' + (j.drafts?.length) + ')');
  assert(j.drafts.every((d: any) => d.status === 'DRAFT'), 'tous DRAFT (contenu propre)');
  const draftId = j.drafts[0].id;

  r = await post(`/admin/growth/ai/drafts/${draftId}/approve`, {});
  j = await r.json();
  assert(r.status < 300 && j.status === 'APPROVED' && j.published === false, 'approve → APPROVED, published=false');

  r = await post(`/admin/growth/ai/drafts/${j.id}/reject`, { reason: 'test' });
  // déjà APPROVED → reject autorisé (passe REJECTED). On vérifie juste 2xx.
  assert(r.status < 300, 'reject 2xx');

  // Readiness (déterministe)
  r = await get(`/admin/growth/ai/lots/${LOT}/readiness`);
  j = await r.json();
  assert(typeof j.overallScore === 'number' && j.overallScore > 0, 'readiness score numérique');

  // Video script AR (UTF-8)
  r = await post(`/admin/growth/ai/lots/${LOT}/video-script`, { language: 'ar' });
  j = await r.json();
  assert(r.status < 300 && j.status === 'OK', 'video-script AR OK');
  assert(JSON.stringify(j.script).match(/[؀-ۿ]/), 'script arabe UTF-8');

  // Generations persistées
  r = await get(`/admin/growth/ai/lots/${LOT}/generations`);
  j = await r.json();
  assert(Array.isArray(j) && j.length >= 3, 'générations persistées (>=3)');

  // RBAC : rôle buyer → 403
  r = await post(`/admin/growth/ai/lots/${LOT}/analyze`, { language: 'fr' }, 'buyer');
  assert(r.status === 403, 'RBAC : buyer → 403 (got ' + r.status + ')');

  // DTO : variants > 3 → 400
  r = await post(`/admin/growth/ai/lots/${LOT}/content`, { channels: ['facebook'], variants: 99 });
  assert(r.status === 400, 'DTO variants>3 → 400 (got ' + r.status + ')');

  console.log('GATE3_HTTP_E2E_PASS');
  await app.close(); await ds.destroy(); process.exit(0);
})().catch((e) => { console.error('PHASE1_HTTP_E2E_FAIL:', e.message); process.exit(1); });
