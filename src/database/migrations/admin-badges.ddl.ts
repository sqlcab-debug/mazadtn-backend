/**
 * Pastilles de nouveautés — sidebar Admin.
 *
 * Tables ADDITIVES & idempotentes (schéma mazadtn, sans FK dure). Stockent UNIQUEMENT
 * l'état de lecture PAR ADMINISTRATEUR des « nouveautés » affichées dans la barre latérale.
 * Aucune donnée métier n'est modifiée. INERTE tant que ADMIN_BADGES_ENABLED !== 'true'
 * (le service ne lit/écrit ces tables que si le flag est actif).
 *
 * Modèle « boîte mail » : un événement = une ligne de signal métier existante, identifiée
 * par un id STABLE `"<menu_key>:<pk>"`. Le compteur d'un menu = nb d'événements « nouveaux »
 * (postérieurs à la baseline d'activation, encore actifs) NON PRÉSENTS dans la table
 * d'acquittement de l'administrateur connecté. L'acquittement est idempotent (PK) et ne
 * porte que sur les événements EFFECTIVEMENT AFFICHÉS (pagination fidèle : 12 → 7 après 5).
 *
 * Rollback : flag OFF ⇒ l'UI retrouve son comportement précédent et les tables sont ignorées
 * (l'état de lecture est CONSERVÉ). Suppression dure éventuelle :
 *   DROP TABLE mazadtn.admin_badge_ack; DROP TABLE mazadtn.admin_badge_config;
 */
export const ADMIN_BADGES_STATEMENTS: { label: string; sql: string }[] = [
  {
    // Repère d'activation (singleton). Baseline : les événements antérieurs à activated_at
    // ne sont JAMAIS comptés comme « nouveaux » (l'historique ne gonfle pas les compteurs).
    label: 'admin_badge_config',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.admin_badge_config (
      id            SMALLINT PRIMARY KEY DEFAULT 1,
      activated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT admin_badge_config_singleton CHECK (id = 1)
    )`,
  },
  {
    // La baseline est figée à la 1re initialisation (ON CONFLICT DO NOTHING ⇒ ne la recule
    // jamais lors d'un redéploiement).
    label: 'admin_badge_config_seed',
    sql: `INSERT INTO mazadtn.admin_badge_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING`,
  },
  {
    // État de lecture par admin. PK (admin_id, event_id) ⇒ acquittement idempotent.
    // event_id = "<menu_key>:<pk de la ligne de signal>" (stable).
    label: 'admin_badge_ack',
    sql: `CREATE TABLE IF NOT EXISTS mazadtn.admin_badge_ack (
      admin_id   UUID        NOT NULL,
      menu_key   TEXT        NOT NULL,
      event_id   TEXT        NOT NULL,
      acked_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (admin_id, event_id)
    )`,
  },
  {
    // Anti-jointure du comptage : (admin_id, menu_key) → événements déjà vus.
    label: 'idx_admin_badge_ack_admin_menu',
    sql: `CREATE INDEX IF NOT EXISTS idx_admin_badge_ack_admin_menu
          ON mazadtn.admin_badge_ack(admin_id, menu_key)`,
  },
];
