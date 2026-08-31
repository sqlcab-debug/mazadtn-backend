/* Phase 0.5 GATE 2B — VRAI HTTP E2E NestJS (controllers + DTO validation + guard +
 * ValidationPipe) contre Postgres réel, dans WSL. Passe par le pipeline HTTP complet
 * (pas un appel de service direct). Aucun appel externe. */
import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import * as fs from 'fs';
import * as path from 'path';
import { AnalyticsController } from '../src/modules/analytics/analytics.controller';
import { AnalyticsService } from '../src/modules/analytics/analytics.service';
import { AttributionService } from '../src/modules/growth-engine/attribution/attribution.service';
import { FavoritesController } from '../src/modules/favorites/favorites.controller';
import { FavoritesService } from '../src/modules/favorites/favorites.service';
import { GrowthConfigService } from '../src/modules/growth-foundations/config/growth-config.service';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard';

function assert(c: any, m: string) { if (!c) throw new Error('ASSERT FAIL: ' + m); }
const TESTUSER = '66666666-6666-6666-6666-666666666666';
const LOT = '77777777-7777-7777-7777-777777777777';

(async () => {
  const ds = new DataSource({
    type: 'postgres', host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 5433),
    username: 'postgres', password: 'test', database: 'mazadtn_test', synchronize: false, entities: [], logging: false,
  });
  await ds.initialize();
  await ds.query(fs.readFileSync(path.join(__dirname, 'phase05-ddl.sql'), 'utf8'));

  const cfgOn: any = { isAttributionEnabled: async () => true, isIdentityStitchingEnabled: async () => true, isFavoritesEnabled: async () => true };
  const emitter: any = { emit: () => true };

  const moduleRef = await Test.createTestingModule({
    controllers: [AnalyticsController, FavoritesController],
    providers: [
      AnalyticsService, AttributionService, FavoritesService,
      { provide: getDataSourceToken(), useValue: ds },
      { provide: DataSource, useValue: ds },
      { provide: GrowthConfigService, useValue: cfgOn },
      { provide: EventEmitter2, useValue: emitter },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({ canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().user = { sub: TESTUSER }; return true; } })
    .compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true, enableImplicitConversion: true }));
  await app.init();
  await app.listen(3999, '127.0.0.1');
  const base = 'http://127.0.0.1:3999';
  const post = (p: string, body: any, headers: any = {}) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const del = (p: string) => fetch(base + p, { method: 'DELETE' });
  const get = (p: string) => fetch(base + p);

  let pass = 0;

  // 1) pageview contrat HISTORIQUE
  let r = await post('/analytics/pageview', { page: '/catalogue', visitorId: 'http-v1' });
  assert(r.status < 300, 'pageview old contract 2xx (got ' + r.status + ')'); pass++;

  // 2) pageview ENRICHI
  r = await post('/analytics/pageview', {
    page: '/lot/x', visitorId: 'http-v2', sessionId: 'http-s2',
    landingUrl: 'https://www.mazadtn.com/?utm_source=facebook', referrer: '',
    utm: { source: 'facebook', medium: 'paid_social', campaign: 'gate2b_http' },
  });
  assert(r.status < 300, 'pageview enriched 2xx (got ' + r.status + ')');
  const touch = await ds.query(`SELECT channel_class, utm_source FROM mazadtn.growth_attribution_touch WHERE visitor_id='http-v2' AND touch_type='first'`);
  assert(touch.length === 1 && touch[0].channel_class === 'PAID' && touch[0].utm_source === 'facebook', 'pageview enriched → first-touch PAID facebook');
  const sess = await ds.query(`SELECT count(*)::int n FROM mazadtn.growth_visitor_session WHERE visitor_id='http-v2'`);
  assert(sess[0].n === 1, 'pageview enriched → session créée'); pass++;

  // 3) DTO / sécurité
  r = await post('/analytics/pageview', { page: '/x', visitorId: 'v', utm: { source: 'a'.repeat(300) } });
  assert(r.status === 400, 'utm oversized → 400 (got ' + r.status + ')');
  r = await post('/analytics/pageview', { page: '/x', visitorId: 'z'.repeat(100) });
  assert(r.status === 400, 'visitorId oversized → 400 (got ' + r.status + ')');
  r = await post('/analytics/pageview', { page: '/x', visitorId: 'v', unexpectedField: 'boom' });
  assert(r.status === 400, 'unknown prop → 400 (got ' + r.status + ')');
  // XSS-like court : accepté (stocké littéral, jamais exécuté), pas de 500
  r = await post('/analytics/pageview', { page: '/x', visitorId: 'http-xss', referrer: '<script>alert(1)</script>' });
  assert(r.status < 300, 'xss-like court → 2xx sans exécution (got ' + r.status + ')');
  const xss = await ds.query(`SELECT referrer FROM mazadtn.growth_attribution_touch WHERE visitor_id='http-xss' AND touch_type='first'`);
  assert(xss.length === 1 && xss[0].referrer === '<script>alert(1)</script>', 'xss stocké littéralement (paramétré)'); pass++;

  // 4) favoris HTTP
  r = await post('/favorites/' + LOT, { source: 'lot_detail' });
  let j = await r.json(); assert(r.status < 300 && j.enabled && j.favorited, 'favorite add 2xx');
  r = await post('/favorites/' + LOT, { source: 'lot_detail' }); j = await r.json(); assert(j.favorited, 'favorite dup idempotent');
  r = await get('/favorites'); j = await r.json(); assert(j.enabled && j.lotIds.includes(LOT), 'GET favorites contient le lot');
  r = await del('/favorites/' + LOT); j = await r.json(); assert(!j.favorited, 'unfavorite');
  r = await get('/favorites'); j = await r.json(); assert(!j.lotIds.includes(LOT), 'favori retiré de la liste');
  r = await post('/favorites/' + LOT, {}); j = await r.json(); assert(j.favorited, 'favorite re-add'); pass++;

  // 5) identity HTTP
  r = await post('/analytics/identity', { visitorId: 'http-v2', linkSource: 'LOGIN' });
  assert(r.status < 300, 'identity 2xx');
  const link = await ds.query(`SELECT count(*)::int n FROM mazadtn.growth_identity_link WHERE visitor_id='http-v2' AND user_id=$1`, [TESTUSER]);
  assert(link[0].n === 1, 'identity link créé via HTTP'); pass++;

  console.log('HTTP_E2E_BLOCKS_PASS=' + pass + '/5');
  console.log('GATE2B_HTTP_E2E_PASS');
  await app.close(); await ds.destroy(); process.exit(0);
})().catch(async (e) => { console.error('HTTP_E2E_FAIL:', e.message); process.exit(1); });
