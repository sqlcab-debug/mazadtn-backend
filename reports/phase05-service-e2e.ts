/* Phase 0.5 GATE 2B — E2E niveau SERVICE (code réel contre Postgres réel, dans WSL).
 * Exécute AttributionService + FavoritesService réels : scénarios A(paid)/B(organic)/C(direct),
 * first/last touch stability, identity idempotence, favoris, émission d'events Growth.
 * Aucun appel externe. Flags simulés ON via stub de GrowthConfigService. */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { AttributionService } from '../src/modules/growth-engine/attribution/attribution.service';
import { FavoritesService } from '../src/modules/favorites/favorites.service';
import * as fs from 'fs';
import * as path from 'path';

function assert(cond: any, msg: string) {
  if (!cond) throw new Error('ASSERT FAIL: ' + msg);
}

(async () => {
  const ds = new DataSource({
    type: 'postgres',
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5433),
    username: 'postgres',
    password: 'test',
    database: 'mazadtn_test',
    synchronize: false,
    entities: [],
    logging: false,
  });
  await ds.initialize();

  // DDL Phase 0.5 + table growth_tracking_events minimale (pour recordConversion).
  const ddl = fs.readFileSync(path.join(__dirname, 'phase05-ddl.sql'), 'utf8');
  await ds.query(ddl);
  await ds.query(`CREATE TABLE IF NOT EXISTS mazadtn.growth_tracking_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), event_type VARCHAR(60) NOT NULL,
    user_id UUID, destination VARCHAR(40) NOT NULL, payload JSONB, consent_ok BOOLEAN DEFAULT false,
    shadow BOOLEAN DEFAULT true, status VARCHAR(20) DEFAULT 'SHADOW', created_at TIMESTAMPTZ DEFAULT NOW())`);

  const events: any[] = [];
  const emitter: any = { emit: (ch: string, msg: any) => { events.push({ ch, msg }); return true; } };
  const cfgOn: any = {
    isAttributionEnabled: async () => true,
    isIdentityStitchingEnabled: async () => true,
    isFavoritesEnabled: async () => true,
  };
  const attribution = new AttributionService(ds as any, cfgOn, emitter);
  const favorites = new FavoritesService(ds as any, cfgOn, emitter);

  const U1 = '44444444-4444-4444-4444-444444444444';
  const LOT = '55555555-5555-5555-5555-555555555555';

  // ── Scénario A — Facebook paid ──
  await attribution.captureTouchpoint({
    visitorId: 'g2b-A', sessionId: 'sA',
    utm: { source: 'facebook', medium: 'paid_social', campaign: 'test_mazadtn_gate2' },
    referrer: '', landingUrl: 'https://www.mazadtn.com/?utm_source=facebook',
  });
  let a = await attribution.getAttribution('g2b-A');
  assert(a.firstTouch, 'A first-touch présent');
  assert(a.lastTouch, 'A last-touch présent');
  assert(a.channel === 'PAID', 'A channel=PAID (got ' + a.channel + ')');
  assert(a.firstTouch.utm_source === 'facebook', 'A utm_source=facebook');
  assert(a.firstTouch.utm_campaign === 'test_mazadtn_gate2', 'A utm_campaign');
  assert(a.confidence && a.confidence.grade, 'A confidence gradée=' + a.confidence.grade);
  const sess = await ds.query(`SELECT page_views FROM mazadtn.growth_visitor_session WHERE visitor_id='g2b-A' AND session_id='sA'`);
  assert(sess.length === 1, 'A session unique');
  // identity + conversions + favori
  await attribution.linkIdentity('g2b-A', U1, 'REGISTER', 'functional');
  await attribution.linkIdentity('g2b-A', U1, 'LOGIN', 'analytics'); // idempotent
  const links = await ds.query(`SELECT count(*)::int n FROM mazadtn.growth_identity_link WHERE visitor_id='g2b-A'`);
  assert(links[0].n === 1, 'A identity idempotent (n=' + links[0].n + ')');
  await attribution.recordConversion('registration', { visitorId: 'g2b-A', userId: U1 });
  await attribution.recordConversion('bid', { visitorId: 'g2b-A', userId: U1, entityId: LOT, valueTnd: 1500 });
  const conv = await ds.query(`SELECT event_type FROM mazadtn.growth_tracking_events WHERE event_type LIKE 'conversion.%' ORDER BY event_type`);
  assert(conv.some((r: any) => r.event_type === 'conversion.registration'), 'A conversion.registration');
  assert(conv.some((r: any) => r.event_type === 'conversion.bid'), 'A conversion.bid');
  const fav1 = await favorites.add(U1, LOT, 'lot_detail');
  assert(fav1.enabled && fav1.favorited, 'A favori ajouté');
  assert(events.some((e) => e.msg?.type === 'lot.favorited'), 'A event lot.favorited émis');
  assert(events.some((e) => e.msg?.type === 'attribution.touch_captured'), 'A event touch_captured émis');
  assert(events.some((e) => e.msg?.type === 'identity.linked'), 'A event identity.linked émis');
  console.log('OK Scénario A (Facebook paid) : PAID, first/last, identity idempotent, conversions reg+bid, favori+events');

  // ── Scénario B — Google organic ──
  await attribution.captureTouchpoint({ visitorId: 'g2b-B', sessionId: 'sB', referrer: 'https://www.google.com/search?q=mazadtn' });
  const b = await attribution.getAttribution('g2b-B');
  assert(b.channel === 'ORGANIC', 'B channel=ORGANIC (got ' + b.channel + ')');
  console.log('OK Scénario B (Google organic) : ORGANIC');

  // ── Scénario C — Direct ──
  await attribution.captureTouchpoint({ visitorId: 'g2b-C', sessionId: 'sC' });
  const c = await attribution.getAttribution('g2b-C');
  assert(c.channel === 'DIRECT', 'C channel=DIRECT (got ' + c.channel + ')');
  console.log('OK Scénario C (Direct sans utm/referrer) : DIRECT');

  // ── First/last touch stability ──
  await attribution.captureTouchpoint({ visitorId: 'g2b-FL', sessionId: 's1', utm: { source: 'facebook', medium: 'paid_social', campaign: 'A' } });
  await attribution.captureTouchpoint({ visitorId: 'g2b-FL', sessionId: 's2', utm: { source: 'newsletter', medium: 'email', campaign: 'B' } });
  const fl = await attribution.getAttribution('g2b-FL');
  assert(fl.firstTouch.utm_campaign === 'A', 'FL first reste A (got ' + fl.firstTouch.utm_campaign + ')');
  assert(fl.lastTouch.utm_campaign === 'B', 'FL last devient B (got ' + fl.lastTouch.utm_campaign + ')');
  assert(fl.firstTouch.channel_class === 'PAID' && fl.lastTouch.channel_class === 'EMAIL', 'FL channels PAID→EMAIL');
  console.log('OK First/Last touch stability : first=A(PAID), last=B(EMAIL)');

  // ── Favoris : dup / remove / re-add ──
  const dup = await favorites.add(U1, LOT, 'lot_detail'); // duplicate
  assert(dup.favorited, 'dup favori idempotent');
  let list = await favorites.list(U1);
  assert(list.lotIds.filter((x) => x === LOT).length === 1, 'favori unique dans la liste');
  await favorites.remove(U1, LOT);
  list = await favorites.list(U1);
  assert(!list.lotIds.includes(LOT), 'favori retiré');
  assert(events.some((e) => e.msg?.type === 'lot.unfavorited'), 'event lot.unfavorited émis');
  await favorites.add(U1, LOT, 'lot_detail'); // re-add
  const hist = await ds.query(`SELECT count(*)::int n, count(*) FILTER (WHERE deleted_at IS NULL)::int act FROM mazadtn.lot_favorites WHERE user_id=$1 AND lot_id=$2`, [U1, LOT]);
  assert(hist[0].act === 1 && hist[0].n >= 2, 'favori re-add : actif=1, historique=' + hist[0].n);
  console.log('OK Favoris : dup idempotent, remove, re-add (actif=1, historique conservé)');

  console.log('GATE2B_SERVICE_E2E_PASS');
  await ds.destroy();
  process.exit(0);
})().catch(async (e) => {
  console.error('SERVICE_E2E_FAIL:', e.message);
  process.exit(1);
});
