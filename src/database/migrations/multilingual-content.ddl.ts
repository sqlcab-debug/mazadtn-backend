/**
 * PHASE 8B-1 — Stockage multilingue des CONTENUS (lots & ventes).
 *
 * Migration STRICTEMENT ADDITIVE, NULLABLE, SANS BACKFILL et IDEMPOTENTE
 * (`ADD COLUMN IF NOT EXISTS` / `CREATE TABLE IF NOT EXISTS`).
 *
 * - Les colonnes d'origine `title` / `description` restent le CONTENU CANONIQUE
 *   et ne sont ni modifiées, ni renommées, ni déplacées.
 * - Les variantes `*_ar` / `*_en` sont présentationnelles : fallback applicatif
 *   `COALESCE(<champ>_<locale>, <champ>)` → une variante absente retombe sur le FR.
 * - AUCUN prix, statut, identifiant, slug ou champ financier n'est touché.
 * - Les variantes NE SONT JAMAIS injectées dans un snapshot signé/haché
 *   (`buildSaleSnapshot`, PV `immutableSnapshot`, décompte vendeur). `lot_versions`,
 *   `sale_versions`, leurs triggers et fonctions de hachage ne sont PAS modifiés.
 *
 * `content_translation_history` : journal additif des éditions de variantes
 * (qui a changé quoi, quand, ancienne→nouvelle valeur, statut de publication).
 * Sans FK dure (comme les autres tables d'audit du projet) pour rester robuste
 * aux permissions et aux ordres de migration.
 */
export const MULTILINGUAL_CONTENT_STATEMENTS: { label: string; sql: string }[] = [
  // ── Lots : 4 colonnes additives nullable (longueurs alignées sur l'original) ──
  {
    label: 'lots_title_ar',
    sql: `ALTER TABLE mazadtn.lots ADD COLUMN IF NOT EXISTS title_ar VARCHAR(250)`,
  },
  {
    label: 'lots_title_en',
    sql: `ALTER TABLE mazadtn.lots ADD COLUMN IF NOT EXISTS title_en VARCHAR(250)`,
  },
  {
    label: 'lots_description_ar',
    sql: `ALTER TABLE mazadtn.lots ADD COLUMN IF NOT EXISTS description_ar TEXT`,
  },
  {
    label: 'lots_description_en',
    sql: `ALTER TABLE mazadtn.lots ADD COLUMN IF NOT EXISTS description_en TEXT`,
  },

  // ── Ventes : 4 colonnes additives nullable ──
  {
    label: 'sales_title_ar',
    sql: `ALTER TABLE mazadtn.sales ADD COLUMN IF NOT EXISTS title_ar VARCHAR(200)`,
  },
  {
    label: 'sales_title_en',
    sql: `ALTER TABLE mazadtn.sales ADD COLUMN IF NOT EXISTS title_en VARCHAR(200)`,
  },
  {
    label: 'sales_description_ar',
    sql: `ALTER TABLE mazadtn.sales ADD COLUMN IF NOT EXISTS description_ar TEXT`,
  },
  {
    label: 'sales_description_en',
    sql: `ALTER TABLE mazadtn.sales ADD COLUMN IF NOT EXISTS description_en TEXT`,
  },

  // ── Journal de traçabilité des traductions (additif, sans FK dure) ──
  {
    label: 'content_translation_history',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.content_translation_history (
      id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      entity_type        VARCHAR(10)  NOT NULL,              -- 'lot' | 'sale'
      entity_id          UUID         NOT NULL,
      locale             VARCHAR(5)   NOT NULL,              -- 'ar' | 'en' (jamais 'fr' : fr = original)
      field              VARCHAR(40)  NOT NULL,              -- 'title' | 'description'
      old_value          TEXT,
      new_value          TEXT,
      actor_id           UUID,
      actor_role         VARCHAR(30),
      actor_email        VARCHAR(180),
      publication_status VARCHAR(20),                        -- statut du lot/vente au moment de l'édition
      created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
    )`,
  },
  {
    label: 'idx_cth_entity',
    sql: `CREATE INDEX IF NOT EXISTS idx_cth_entity
          ON mazadtn.content_translation_history(entity_type, entity_id)`,
  },
  {
    label: 'idx_cth_locale_field',
    sql: `CREATE INDEX IF NOT EXISTS idx_cth_locale_field
          ON mazadtn.content_translation_history(entity_type, locale, field)`,
  },
  {
    label: 'idx_cth_created',
    sql: `CREATE INDEX IF NOT EXISTS idx_cth_created
          ON mazadtn.content_translation_history(created_at DESC)`,
  },
];
