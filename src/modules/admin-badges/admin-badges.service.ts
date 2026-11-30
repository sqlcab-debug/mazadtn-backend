import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  BadgeSignal,
  activeSignals,
  isBadgesEnabled,
  signalByMenuKey,
} from './admin-badges.constants';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BadgeCounts {
  counts: Record<string, number>;
  groups: Record<string, number>;
  asOf: string;
  enabled: boolean;
}

/**
 * Pastilles de nouveautés — sidebar Admin.
 *
 * Modèle « boîte mail » : compteur d'un menu = nb d'événements métier « actifs »
 * (postérieurs à la baseline d'activation) NON acquittés par l'administrateur connecté.
 * L'acquittement porte sur des id d'événement STABLES et effectivement affichés (idempotent,
 * vérifié côté serveur). Tout vient du registre VÉRIFIÉ `BADGE_SIGNALS` (aucune entrée
 * utilisateur dans le SQL de structure ; admin_id / ids paramétrés).
 *
 * INERTE si ADMIN_BADGES_ENABLED !== 'true' : renvoie des compteurs vides et n'acquitte rien.
 */
@Injectable()
export class AdminBadgesService {
  private readonly logger = new Logger(AdminBadgesService.name);

  constructor(private readonly dataSource: DataSource) {}

  isEnabled(): boolean {
    return isBadgesEnabled();
  }

  /** Baseline d'activation : les événements antérieurs ne comptent jamais comme neufs. */
  private async baseline(): Promise<Date> {
    const rows = await this.dataSource.query(
      `SELECT activated_at FROM mazadtn.admin_badge_config WHERE id = 1 LIMIT 1`,
    );
    // Repli prudent : si la ligne n'existe pas encore, « maintenant » (rien n'est neuf).
    return rows?.[0]?.activated_at ? new Date(rows[0].activated_at) : new Date();
  }

  /** SQL de l'anti-jointure d'acquittement (événements déjà vus par cet admin). */
  private notAckedClause(s: BadgeSignal, adminParam: string): string {
    return `NOT EXISTS (
      SELECT 1 FROM mazadtn.admin_badge_ack a
      WHERE a.admin_id = ${adminParam}
        AND a.event_id = '${s.menuKey}:' || s.${s.pk}::text
    )`;
  }

  /**
   * Tous les compteurs autorisés, en UNE seule requête agrégée (pas 1 requête/menu).
   * Permissions : sidebar Admin = admin/super_admin ⇒ portée globale (cf. constants).
   */
  async getCounts(adminId: string): Promise<BadgeCounts> {
    const asOf = new Date().toISOString();
    const empty: BadgeCounts = { counts: {}, groups: {}, asOf, enabled: false };
    if (!this.isEnabled() || !UUID_RE.test(String(adminId || ''))) return empty;

    const signals = activeSignals();
    if (signals.length === 0) return { ...empty, enabled: true };

    const base = await this.baseline();
    // $1 = baseline, $2 = adminId
    const subqueries = signals.map(
      (s) => `SELECT '${s.menuKey}' AS menu_key, COUNT(*)::int AS n
        FROM ${s.table} s
        WHERE (${s.activeWhere})
          AND (${s.tsExpr}) > $1
          AND ${this.notAckedClause(s, '$2')}`,
    );
    const sql = subqueries.join('\nUNION ALL\n');

    let rows: Array<{ menu_key: string; n: number }> = [];
    try {
      rows = await this.dataSource.query(sql, [base, adminId]);
    } catch (e: any) {
      // Best-effort : un signal cassé (table absente sur un env) ne doit pas faire tomber
      // toute la sidebar. On log et on renvoie ce qu'on a (vide).
      this.logger.warn(`[badges] getCounts échoué: ${e?.message}`);
      return { ...empty, enabled: true };
    }

    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.menu_key] = Number(r.n || 0);

    const groups: Record<string, number> = {};
    for (const s of signals) {
      groups[s.sectionId] = (groups[s.sectionId] || 0) + (counts[s.menuKey] || 0);
    }
    return { counts, groups, asOf, enabled: true };
  }

  /**
   * Ids d'événement NON VUS pour un menu, dans l'ordre d'affichage (plus récents d'abord),
   * paginés. Le frontend acquitte EXACTEMENT les ids qu'il a affichés.
   */
  async listEvents(
    adminId: string,
    menuKey: string,
    limit = 20,
    offset = 0,
  ): Promise<{ eventIds: string[]; menuKey: string }> {
    if (!this.isEnabled()) return { eventIds: [], menuKey };
    const s = signalByMenuKey(menuKey);
    if (!s || !UUID_RE.test(String(adminId || ''))) return { eventIds: [], menuKey };

    const lim = Math.min(Math.max(Number(limit) || 20, 1), 200);
    const off = Math.max(Number(offset) || 0, 0);
    const base = await this.baseline();
    const sql = `
      SELECT ('${s.menuKey}:' || s.${s.pk}::text) AS event_id
        FROM ${s.table} s
        WHERE (${s.activeWhere})
          AND (${s.tsExpr}) > $1
          AND ${this.notAckedClause(s, '$2')}
        ORDER BY (${s.tsExpr}) DESC
        LIMIT ${lim} OFFSET ${off}`;
    try {
      const rows = await this.dataSource.query(sql, [base, adminId]);
      return { eventIds: rows.map((r: any) => r.event_id), menuKey };
    } catch (e: any) {
      this.logger.warn(`[badges] listEvents(${menuKey}) échoué: ${e?.message}`);
      return { eventIds: [], menuKey };
    }
  }

  /**
   * Acquitte des événements AFFICHÉS. Idempotent (PK admin_id+event_id). Vérifie côté serveur
   * que chaque événement référence bien une ligne réelle du signal (accessible à l'admin) :
   * un id forgé / hors signal est ignoré. Renvoie les compteurs rafraîchis.
   */
  async ack(
    adminId: string,
    eventIds: string[],
  ): Promise<{ acked: number } & BadgeCounts> {
    const counts0 = await this.getCounts(adminId);
    if (!this.isEnabled() || !UUID_RE.test(String(adminId || ''))) {
      return { acked: 0, ...counts0 };
    }
    const ids = Array.isArray(eventIds) ? eventIds : [];
    // Baseline d'activation : on n'acquitte JAMAIS un événement antérieur (non éligible au
    // compteur). Le panneau peut présenter des lignes historiques (ex. question ouverte mais
    // créée avant l'activation) ; le serveur ne doit écrire que les acquittements des
    // nouveautés réellement comptées (parité stricte ack ⟺ compteur).
    const base = await this.baseline();

    // 1) Parse + valide + regroupe par menu (uniquement signaux connus, pk uuid).
    const byMenu = new Map<string, { pks: string[]; eventIds: string[] }>();
    for (const raw of ids) {
      if (typeof raw !== 'string') continue;
      const idx = raw.indexOf(':');
      if (idx <= 0) continue;
      const menuKey = raw.slice(0, idx);
      const pk = raw.slice(idx + 1);
      const s = signalByMenuKey(menuKey);
      if (!s || !UUID_RE.test(pk)) continue;
      const bucket = byMenu.get(menuKey) || { pks: [], eventIds: [] };
      bucket.pks.push(pk);
      bucket.eventIds.push(`${menuKey}:${pk}`);
      byMenu.set(menuKey, bucket);
    }

    // 2) Contrôle d'accès / éligibilité : ne garder que les event_id qui référencent une
    // NOUVEAUTÉ ÉLIGIBLE — réellement ACTIVE (`activeWhere`) ET postérieure à la baseline
    // (même critère que le compteur). Un id inexistant, résolu, hors signal, ou antérieur à
    // l'activation est refusé (jamais acquitté) ⇒ parité stricte ack ⟺ compteur, et aucune
    // ligne historique écrite.
    const toInsert: Array<{ menuKey: string; eventId: string }> = [];
    for (const [menuKey, bucket] of byMenu.entries()) {
      const s = signalByMenuKey(menuKey)!;
      try {
        const existing: Array<{ id: string }> = await this.dataSource.query(
          `SELECT ${s.pk}::text AS id FROM ${s.table}
             WHERE ${s.pk} = ANY($1::uuid[]) AND (${s.activeWhere}) AND (${s.tsExpr}) > $2`,
          [bucket.pks, base],
        );
        const ok = new Set(existing.map((r) => String(r.id)));
        for (const pk of bucket.pks) {
          if (ok.has(pk)) toInsert.push({ menuKey, eventId: `${menuKey}:${pk}` });
        }
      } catch (e: any) {
        this.logger.warn(`[badges] ack access-check ${menuKey} échoué: ${e?.message}`);
      }
    }

    // 3) Upsert idempotent (ON CONFLICT DO NOTHING).
    let acked = 0;
    if (toInsert.length > 0) {
      const values: string[] = [];
      const params: any[] = [adminId];
      let p = 2;
      for (const it of toInsert) {
        values.push(`($1, $${p}, $${p + 1}, NOW())`);
        params.push(it.menuKey, it.eventId);
        p += 2;
      }
      try {
        const res = await this.dataSource.query(
          `INSERT INTO mazadtn.admin_badge_ack (admin_id, menu_key, event_id, acked_at)
             VALUES ${values.join(', ')}
           ON CONFLICT (admin_id, event_id) DO NOTHING`,
          params,
        );
        // pg renvoie le nb de lignes réellement insérées (nouvelles) dans rowCount ;
        // via dataSource.query on ne l'a pas toujours → on compte les cibles validées.
        acked = toInsert.length;
        void res;
      } catch (e: any) {
        this.logger.warn(`[badges] ack insert échoué: ${e?.message}`);
      }
    }

    const counts1 = await this.getCounts(adminId);
    return { acked, ...counts1 };
  }
}
