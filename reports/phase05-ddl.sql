CREATE SCHEMA IF NOT EXISTS mazadtn;
CREATE TABLE IF NOT EXISTS mazadtn.growth_visitor_session (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      visitor_id    VARCHAR(64) NOT NULL,
      session_id    VARCHAR(64) NOT NULL,
      first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      landing_url   VARCHAR(2048),
      referrer      VARCHAR(2048),
      country_code  VARCHAR(4),
      country       VARCHAR(120),
      city          VARCHAR(160),
      user_agent_hash VARCHAR(128),
      page_views    INTEGER NOT NULL DEFAULT 0,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_visitor_session
      ON mazadtn.growth_visitor_session (visitor_id, session_id);
CREATE INDEX IF NOT EXISTS idx_growth_visitor_session_visitor
      ON mazadtn.growth_visitor_session (visitor_id, last_seen_at DESC);
CREATE TABLE IF NOT EXISTS mazadtn.growth_attribution_touch (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      visitor_id    VARCHAR(64) NOT NULL,
      session_id    VARCHAR(64),
      touch_type    VARCHAR(8) NOT NULL DEFAULT 'first',   -- 'first' | 'last'
      utm_source    VARCHAR(200),
      utm_medium    VARCHAR(200),
      utm_campaign  VARCHAR(200),
      utm_content   VARCHAR(200),
      utm_term      VARCHAR(200),
      channel_class VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',-- DIRECT/ORGANIC/PAID/EMAIL/SOCIAL/REFERRAL/UNKNOWN
      campaign_id   UUID,
      creative_id   UUID,
      landing_url   VARCHAR(2048),
      referrer      VARCHAR(2048),
      gclid         VARCHAR(255),
      fbclid        VARCHAR(255),
      captured_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_attribution_touch_first
      ON mazadtn.growth_attribution_touch (visitor_id)
      WHERE touch_type = 'first';
CREATE INDEX IF NOT EXISTS idx_growth_attribution_touch_visitor
      ON mazadtn.growth_attribution_touch (visitor_id, touch_type, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_growth_attribution_touch_campaign
      ON mazadtn.growth_attribution_touch (campaign_id)
      WHERE campaign_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS mazadtn.growth_identity_link (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      visitor_id    VARCHAR(64) NOT NULL,
      user_id       UUID NOT NULL,
      linked_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      link_source   VARCHAR(16) NOT NULL DEFAULT 'LOGIN',  -- REGISTER | LOGIN | VERIFY
      consent_basis VARCHAR(16) NOT NULL DEFAULT 'functional', -- functional | analytics | ads
      revoked_at    TIMESTAMPTZ
    );
CREATE UNIQUE INDEX IF NOT EXISTS uq_growth_identity_link
      ON mazadtn.growth_identity_link (visitor_id, user_id);
CREATE INDEX IF NOT EXISTS idx_growth_identity_link_user
      ON mazadtn.growth_identity_link (user_id, linked_at DESC);
CREATE TABLE IF NOT EXISTS mazadtn.lot_favorites (
      id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id    UUID NOT NULL,
      lot_id     UUID NOT NULL,
      source     VARCHAR(40) NOT NULL DEFAULT 'lot_detail',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      deleted_at TIMESTAMPTZ
    );
CREATE UNIQUE INDEX IF NOT EXISTS uq_lot_favorites_active
      ON mazadtn.lot_favorites (user_id, lot_id)
      WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_lot_favorites_user
      ON mazadtn.lot_favorites (user_id, created_at DESC)
      WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_lot_favorites_lot
      ON mazadtn.lot_favorites (lot_id)
      WHERE deleted_at IS NULL;
