\set ON_ERROR_STOP on
-- ===== Phase 0.5 — assertions comportementales DB (Postgres réel) =====
-- first-touch idempotence : 2 inserts 'first' pour V1 → 1 seule ligne, non mutée.
INSERT INTO mazadtn.growth_attribution_touch (visitor_id, touch_type, channel_class, utm_source)
VALUES ('V1','first','PAID','facebook') ON CONFLICT (visitor_id) WHERE touch_type='first' DO NOTHING;
INSERT INTO mazadtn.growth_attribution_touch (visitor_id, touch_type, channel_class, utm_source)
VALUES ('V1','first','ORGANIC','google') ON CONFLICT (visitor_id) WHERE touch_type='first' DO NOTHING;
DO $$ DECLARE n int; s text; BEGIN
  SELECT count(*), max(utm_source) INTO n,s FROM mazadtn.growth_attribution_touch WHERE visitor_id='V1' AND touch_type='first';
  IF n<>1 THEN RAISE EXCEPTION 'FAIL first-touch idempotence: % rows', n; END IF;
  IF s<>'facebook' THEN RAISE EXCEPTION 'FAIL first-touch mutated: %', s; END IF;
  RAISE NOTICE 'OK first-touch idempotence (stable=facebook)';
END $$;

-- last-touch : remplacé à chaque capture → 1 ligne, valeur = dernière.
DELETE FROM mazadtn.growth_attribution_touch WHERE visitor_id='V1' AND touch_type='last';
INSERT INTO mazadtn.growth_attribution_touch (visitor_id, touch_type, channel_class, utm_source) VALUES ('V1','last','PAID','facebook');
DELETE FROM mazadtn.growth_attribution_touch WHERE visitor_id='V1' AND touch_type='last';
INSERT INTO mazadtn.growth_attribution_touch (visitor_id, touch_type, channel_class, utm_source) VALUES ('V1','last','ORGANIC','google');
DO $$ DECLARE n int; s text; BEGIN
  SELECT count(*), max(utm_source) INTO n,s FROM mazadtn.growth_attribution_touch WHERE visitor_id='V1' AND touch_type='last';
  IF n<>1 THEN RAISE EXCEPTION 'FAIL last-touch count: %', n; END IF;
  IF s<>'google' THEN RAISE EXCEPTION 'FAIL last-touch not updated: %', s; END IF;
  RAISE NOTICE 'OK last-touch replace (updated=google)';
END $$;

-- session upsert : 2 inserts (V1,S1) → 1 ligne, page_views=2.
INSERT INTO mazadtn.growth_visitor_session (visitor_id, session_id, page_views) VALUES ('V1','S1',1)
  ON CONFLICT (visitor_id, session_id) DO UPDATE SET page_views = mazadtn.growth_visitor_session.page_views+1, last_seen_at=NOW();
INSERT INTO mazadtn.growth_visitor_session (visitor_id, session_id, page_views) VALUES ('V1','S1',1)
  ON CONFLICT (visitor_id, session_id) DO UPDATE SET page_views = mazadtn.growth_visitor_session.page_views+1, last_seen_at=NOW();
DO $$ DECLARE n int; pv int; BEGIN
  SELECT count(*), max(page_views) INTO n,pv FROM mazadtn.growth_visitor_session WHERE visitor_id='V1' AND session_id='S1';
  IF n<>1 THEN RAISE EXCEPTION 'FAIL session unique: %', n; END IF;
  IF pv<>2 THEN RAISE EXCEPTION 'FAIL session page_views: %', pv; END IF;
  RAISE NOTICE 'OK session upsert (page_views=2)';
END $$;

-- identity link idempotence.
INSERT INTO mazadtn.growth_identity_link (visitor_id,user_id,link_source,consent_basis)
VALUES ('V1','11111111-1111-1111-1111-111111111111','LOGIN','functional') ON CONFLICT (visitor_id,user_id) DO NOTHING;
INSERT INTO mazadtn.growth_identity_link (visitor_id,user_id,link_source,consent_basis)
VALUES ('V1','11111111-1111-1111-1111-111111111111','REGISTER','ads') ON CONFLICT (visitor_id,user_id) DO NOTHING;
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM mazadtn.growth_identity_link WHERE visitor_id='V1';
  IF n<>1 THEN RAISE EXCEPTION 'FAIL identity idempotence: %', n; END IF;
  RAISE NOTICE 'OK identity link idempotence';
END $$;

-- favoris : unicité sur actifs + re-add après soft delete.
INSERT INTO mazadtn.lot_favorites (user_id, lot_id, source)
VALUES ('22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','lot_detail')
  ON CONFLICT (user_id,lot_id) WHERE deleted_at IS NULL DO NOTHING;
INSERT INTO mazadtn.lot_favorites (user_id, lot_id, source)
VALUES ('22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','lot_detail')
  ON CONFLICT (user_id,lot_id) WHERE deleted_at IS NULL DO NOTHING;
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM mazadtn.lot_favorites
   WHERE user_id='22222222-2222-2222-2222-222222222222' AND deleted_at IS NULL;
  IF n<>1 THEN RAISE EXCEPTION 'FAIL fav active unique: %', n; END IF;
  RAISE NOTICE 'OK favoris unicité active';
END $$;
UPDATE mazadtn.lot_favorites SET deleted_at=NOW()
 WHERE user_id='22222222-2222-2222-2222-222222222222'
   AND lot_id='33333333-3333-3333-3333-333333333333' AND deleted_at IS NULL;
INSERT INTO mazadtn.lot_favorites (user_id, lot_id, source)
VALUES ('22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333','lot_detail')
  ON CONFLICT (user_id,lot_id) WHERE deleted_at IS NULL DO NOTHING;
DO $$ DECLARE act int; tot int; BEGIN
  SELECT count(*) FILTER (WHERE deleted_at IS NULL), count(*) INTO act, tot FROM mazadtn.lot_favorites
   WHERE user_id='22222222-2222-2222-2222-222222222222' AND lot_id='33333333-3333-3333-3333-333333333333';
  IF act<>1 THEN RAISE EXCEPTION 'FAIL fav re-add active: %', act; END IF;
  IF tot<2 THEN RAISE EXCEPTION 'FAIL fav soft-delete history: %', tot; END IF;
  RAISE NOTICE 'OK favoris re-add après soft delete (actifs=1, historique=%)', tot;
END $$;

SELECT 'ALL_DB_ASSERTIONS_PASSED' AS result;
