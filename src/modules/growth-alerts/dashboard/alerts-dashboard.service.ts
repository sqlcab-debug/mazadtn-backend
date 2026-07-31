import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * AlertsDashboardService — vues d'observabilité (lecture seule, jamais de PII).
 * Toutes les métriques dérivent des tables growth_alert_*. Aucune action externe.
 */
@Injectable()
export class AlertsDashboardService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async q(sql: string, params: any[] = []): Promise<any[]> {
    try {
      return (await this.ds.query(sql, params)) ?? [];
    } catch {
      return [];
    }
  }

  /** Compteurs globaux : calculées / bloquées / par statut. */
  async overview() {
    const rows = await this.q(
      `SELECT
         COUNT(*)                                             AS total,
         COUNT(*) FILTER (WHERE status='MATCHED')             AS matched,
         COUNT(*) FILTER (WHERE status='BLOCKED_CONSENT')     AS blocked_consent,
         COUNT(*) FILTER (WHERE status='BLOCKED_FREQUENCY')   AS blocked_frequency,
         COUNT(*) FILTER (WHERE status='BLOCKED_PREFERENCES') AS blocked_preferences,
         COUNT(DISTINCT user_id)                              AS users,
         COUNT(*) FILTER (WHERE shadow)                       AS shadow
       FROM mazadtn.growth_alert_matches`,
    );
    const r = rows?.[0] ?? {};
    return {
      total: Number(r.total ?? 0),
      matched: Number(r.matched ?? 0),
      blockedConsent: Number(r.blocked_consent ?? 0),
      blockedFrequency: Number(r.blocked_frequency ?? 0),
      blockedPreferences: Number(r.blocked_preferences ?? 0),
      users: Number(r.users ?? 0),
      shadow: Number(r.shadow ?? 0),
    };
  }

  /** Répartition par priorité. */
  byPriority() {
    return this.q(
      `SELECT priority, COUNT(*) AS n FROM mazadtn.growth_alert_matches GROUP BY priority ORDER BY priority`,
    );
  }

  /** Répartition par canal. */
  byChannel() {
    return this.q(
      `SELECT channel, COUNT(*) AS n FROM mazadtn.growth_alert_matches GROUP BY channel ORDER BY n DESC`,
    );
  }

  /** Matches récents (sans PII : ids seulement). */
  recentMatches(limit = 50) {
    return this.q(
      `SELECT id, event_type, user_id, rule_id, priority, channel, status, scheduled_at, created_at
       FROM mazadtn.growth_alert_matches ORDER BY created_at DESC LIMIT $1`,
      [Math.min(limit, 200)],
    );
  }

  /** Alertes bloquées (rejetées) récentes, avec raison. */
  blocked(limit = 50) {
    return this.q(
      `SELECT id, event_type, user_id, priority, channel, status, reason, created_at
       FROM mazadtn.growth_alert_matches
       WHERE status LIKE 'BLOCKED_%' ORDER BY created_at DESC LIMIT $1`,
      [Math.min(limit, 200)],
    );
  }

  /** Consentements marketing (agrégat par canal). */
  async consents() {
    const rows = await this.q(
      `SELECT
         COUNT(*) FILTER (WHERE email_opt_in)    AS email,
         COUNT(*) FILTER (WHERE sms_opt_in)      AS sms,
         COUNT(*) FILTER (WHERE whatsapp_opt_in) AS whatsapp,
         COUNT(*) FILTER (WHERE push_opt_in)     AS push,
         COUNT(*)                                AS total
       FROM mazadtn.growth_marketing_consents`,
    );
    const r = rows?.[0] ?? {};
    return {
      email: Number(r.email ?? 0), sms: Number(r.sms ?? 0),
      whatsapp: Number(r.whatsapp ?? 0), push: Number(r.push ?? 0), total: Number(r.total ?? 0),
    };
  }

  /** Fréquences : utilisateurs les plus sollicités (par fenêtre 'day'). */
  frequencies(limit = 20) {
    return this.q(
      `SELECT user_id, bucket_key, count
       FROM mazadtn.growth_alert_frequency WHERE "window"='day'
       ORDER BY count DESC LIMIT $1`,
      [Math.min(limit, 100)],
    );
  }

  /** Top catégories ciblées par les règles actives. */
  topCategories(limit = 20) {
    return this.q(
      `SELECT config->>'categoryId' AS category_id, COUNT(*) AS n
       FROM mazadtn.growth_alert_rules
       WHERE is_active AND rule_type='category' AND config ? 'categoryId'
       GROUP BY config->>'categoryId' ORDER BY n DESC LIMIT $1`,
      [Math.min(limit, 100)],
    );
  }

  /** Top recherches (mots-clés) des règles actives. */
  topSearches(limit = 20) {
    return this.q(
      `SELECT lower(config->>'keyword') AS keyword, COUNT(*) AS n
       FROM mazadtn.growth_alert_rules
       WHERE is_active AND rule_type='keyword' AND config ? 'keyword'
       GROUP BY lower(config->>'keyword') ORDER BY n DESC LIMIT $1`,
      [Math.min(limit, 100)],
    );
  }

  /** Règles : compteurs par type. */
  rulesByType() {
    return this.q(
      `SELECT rule_type, COUNT(*) AS n, COUNT(*) FILTER (WHERE is_active) AS active
       FROM mazadtn.growth_alert_rules GROUP BY rule_type ORDER BY n DESC`,
    );
  }

  /** Vue agrégée complète (un seul appel admin). */
  async full() {
    const [overview, byPriority, byChannel, consents, topCategories, topSearches, rulesByType] =
      await Promise.all([
        this.overview(), this.byPriority(), this.byChannel(), this.consents(),
        this.topCategories(), this.topSearches(), this.rulesByType(),
      ]);
    return { overview, byPriority, byChannel, consents, topCategories, topSearches, rulesByType };
  }
}
