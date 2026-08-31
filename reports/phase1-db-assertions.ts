/* Phase 1 GATE 3 — assertions DB (§34) via MarketingContentService réel contre PG WSL. */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { MarketingContentService } from '../src/modules/marketing-content/marketing-content.service';
import { MockAiProvider } from '../src/modules/ai-provider/mock-ai-provider';
import { MARKETING_AI_STATEMENTS } from '../src/database/migrations/marketing-ai.ddl';

function assert(c: any, m: string) { if (!c) throw new Error('ASSERT FAIL: ' + m); }
const LOT = 'aaaa1111-0000-0000-0000-000000000001';
const ACTOR = 'bbbb2222-0000-0000-0000-000000000002';

(async () => {
  const ds = new DataSource({ type: 'postgres', host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5433), username: 'postgres', password: 'test', database: 'mazadtn_test', synchronize: false, entities: [], logging: false });
  await ds.initialize();
  await ds.query('CREATE SCHEMA IF NOT EXISTS mazadtn');
  for (const s of MARKETING_AI_STATEMENTS) await ds.query(s.sql);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.categories (id UUID PRIMARY KEY, name_fr TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.sellers (id UUID PRIMARY KEY, seller_type TEXT)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lots (id UUID PRIMARY KEY, title TEXT, description TEXT, category_id UUID, seller_id UUID, location_city TEXT, location_governorate TEXT, starting_price NUMERIC, reserve_price NUMERIC, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, view_count INT DEFAULT 0, bid_count INT DEFAULT 0, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_photos (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.lot_favorites (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, deleted_at TIMESTAMPTZ)`);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.bids (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), lot_id UUID, bidder_user_id UUID)`);
  await ds.query(`INSERT INTO mazadtn.categories VALUES ('cccc0000-0000-0000-0000-0000000000c1','Engins BTP') ON CONFLICT DO NOTHING`);
  await ds.query(`INSERT INTO mazadtn.sellers VALUES ('eeee0000-0000-0000-0000-0000000000e1','pro') ON CONFLICT DO NOTHING`);
  await ds.query(`INSERT INTO mazadtn.lots (id,title,description,category_id,seller_id,location_governorate,starting_price,ends_at,view_count,bid_count)
    VALUES ($1,'JCB TLT35 2004',$2,'cccc0000-0000-0000-0000-0000000000c1','eeee0000-0000-0000-0000-0000000000e1','Sfax',15000,'2099-01-01',120,4) ON CONFLICT DO NOTHING`,
    [LOT, 'Chariot télescopique JCB TLT35, bon état, capacité indiquée sur la fiche technique du lot. '.repeat(3)]);
  for (let i = 0; i < 5; i++) await ds.query(`INSERT INTO mazadtn.lot_photos (lot_id) VALUES ($1)`, [LOT]);

  const svc = new MarketingContentService(ds as any, new MockAiProvider() as any,
    { isAiEnabled: async () => true, isAiMarketingContentEnabled: async () => true, isAiReadinessEnabled: async () => true } as any,
    { emit: () => true } as any);

  await svc.analyzeLot(LOT, 'fr', ACTOR);
  const gen1 = await svc.generateContent(LOT, { channels: ['facebook'], language: 'fr', variants: 1 }, ACTOR);
  const draftId = gen1.drafts[0].id;
  const genCountBefore = (await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_ai_generation WHERE entity_id=$1`, [LOT]))[0].n;

  // Approve
  const appr = await svc.approveDraft(draftId, ACTOR);
  assert(appr.status === 'APPROVED' && appr.published === false, 'approve → APPROVED, published=false');

  // Regenerate (nouvel appel) → nouveaux enregistrements
  await svc.generateContent(LOT, { channels: ['facebook'], language: 'fr', variants: 1 }, ACTOR);
  const genCountAfter = (await ds.query(`SELECT COUNT(*)::int n FROM mazadtn.growth_ai_generation WHERE entity_id=$1`, [LOT]))[0].n;
  assert(genCountAfter > genCountBefore, `regenerate crée un nouvel enregistrement (${genCountBefore}→${genCountAfter})`);

  // §34 assertions
  const gens = await ds.query(`SELECT provider, prompt_version, prompt_name, status FROM mazadtn.growth_ai_generation WHERE entity_id=$1`, [LOT]);
  assert(gens.every((g: any) => g.provider === 'mock'), 'provider=mock partout');
  assert(gens.every((g: any) => g.prompt_version === 1), 'prompt_version persistée');
  assert(gens.some((g: any) => g.prompt_name === 'LOT_ANALYSIS_V1'), 'prompt_name analyse persisté');

  const appDraft = await ds.query(`SELECT status, reviewed_by FROM mazadtn.growth_marketing_content_draft WHERE id=$1`, [draftId]);
  assert(appDraft[0].status === 'APPROVED' && appDraft[0].reviewed_by === ACTOR, "actor d'approbation persisté");

  // Aucune PII stockée (scan structured_output + content en JS)
  const rowsG = await ds.query(`SELECT structured_output::text t FROM mazadtn.growth_ai_generation WHERE entity_id=$1`, [LOT]);
  const rowsD = await ds.query(`SELECT content::text t FROM mazadtn.growth_marketing_content_draft WHERE lot_id=$1`, [LOT]);
  const blob = [...rowsG, ...rowsD].map((r: any) => r.t || '').join(' ');
  const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
  const PHONE = /(?:\+?\d[\s.-]?){8,}/;
  assert(!EMAIL.test(blob) && !PHONE.test(blob), 'aucune PII (email/téléphone) dans les données stockées');

  console.log('GATE3_DB_ASSERTIONS_PASS (gens=' + gens.length + ', provider=mock, approve=non publié, regenerate=new, 0 PII)');
  await ds.destroy(); process.exit(0);
})().catch((e) => { console.error('DB_ASSERT_FAIL:', e.message); process.exit(1); });
