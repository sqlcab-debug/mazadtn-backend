import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import * as crypto from 'crypto';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';

/**
 * SegmentationService — squelette du moteur de segmentation, **monitor-only / shadow**.
 * Calcule l'appartenance aux segments par requêtes LECTURE SEULE (aucune décision
 * bloquante, aucune campagne, aucune IA). Gated `growth.segmentation.enabled`.
 */
@Injectable()
export class SegmentationService implements OnModuleInit {
  private readonly logger = new Logger('Segmentation');

  // Définitions MVP. `sql` (optionnel) renvoie des `user_id` ; sans sql → défini mais 0.
  private readonly SEGMENTS: Array<{ key: string; label: string; sql?: string }> = [
    { key: 'new_user', label: 'Nouvel inscrit (7j)', sql: `SELECT id AS user_id FROM mazadtn.users WHERE created_at > NOW() - INTERVAL '7 days'` },
    { key: 'verified_buyer', label: 'Acheteur vérifié', sql: `SELECT id AS user_id FROM mazadtn.users WHERE is_email_verified = true AND LOWER(role) IN ('buyer','encherisseur')` },
    { key: 'active_bidder', label: 'Enchérisseur actif (30j)', sql: `SELECT DISTINCT bidder_user_id AS user_id FROM mazadtn.bids WHERE created_at > NOW() - INTERVAL '30 days' AND bidder_user_id IS NOT NULL` },
    { key: 'outbid_user', label: 'Surenchéri (30j)', sql: `SELECT DISTINCT bidder_user_id AS user_id FROM mazadtn.bids WHERE status='outbid' AND created_at > NOW() - INTERVAL '30 days' AND bidder_user_id IS NOT NULL` },
    { key: 'winner', label: 'Gagnant (lot vendu)', sql: `SELECT DISTINCT b.bidder_user_id AS user_id FROM mazadtn.bids b JOIN mazadtn.lots l ON l.id=b.lot_id WHERE b.status='winning' AND l.status='sold' AND b.bidder_user_id IS NOT NULL` },
    { key: 'overdue_payment', label: 'Paiement en retard', sql: `SELECT DISTINCT winner_user_id::uuid AS user_id FROM mazadtn.payments WHERE status='overdue' AND winner_user_id IS NOT NULL AND winner_user_id ~ '^[0-9a-fA-F-]{36}$'` },
    { key: 'seller_new', label: 'Vendeur récent (30j)', sql: `SELECT id AS user_id FROM mazadtn.users WHERE LOWER(role) IN ('seller','vendeur','vendor') AND created_at > NOW() - INTERVAL '30 days'` },
    { key: 'seller_active', label: 'Vendeur actif (30j)', sql: `SELECT DISTINCT seller_id AS user_id FROM mazadtn.lots WHERE created_at > NOW() - INTERVAL '30 days' AND seller_id IS NOT NULL` },
    { key: 'vip_buyer', label: 'Acheteur VIP', sql: `SELECT user_id FROM mazadtn.crm_client_profiles WHERE customer_status='VIP'` },
    { key: 'at_risk_user', label: 'Client à risque', sql: `SELECT user_id FROM mazadtn.crm_client_profiles WHERE risk_level='HIGH'` },
    { key: 'inactive_30d', label: 'Inactif 30j', sql: `SELECT id AS user_id FROM mazadtn.users WHERE last_login_at IS NOT NULL AND last_login_at < NOW() - INTERVAL '30 days' AND last_login_at >= NOW() - INTERVAL '60 days'` },
    { key: 'inactive_60d', label: 'Inactif 60j', sql: `SELECT id AS user_id FROM mazadtn.users WHERE last_login_at IS NOT NULL AND last_login_at < NOW() - INTERVAL '60 days' AND last_login_at >= NOW() - INTERVAL '90 days'` },
    { key: 'inactive_90d', label: 'Inactif 90j+', sql: `SELECT id AS user_id FROM mazadtn.users WHERE last_login_at IS NOT NULL AND last_login_at < NOW() - INTERVAL '90 days'` },
  ];

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      for (const s of this.SEGMENTS) {
        await this.ds.query(
          `INSERT INTO mazadtn.growth_segments (key, label, mode, is_active)
           VALUES ($1,$2,'shadow',true)
           ON CONFLICT (key) DO UPDATE SET label=EXCLUDED.label`,
          [s.key, s.label],
        );
      }
    } catch (e: any) {
      this.logger.warn(`seed segments échoué: ${e?.message}`);
    }
  }

  list() {
    return this.ds.query(`SELECT * FROM mazadtn.growth_segments ORDER BY key`);
  }

  async getOne(key: string) {
    const seg = (await this.ds.query(`SELECT * FROM mazadtn.growth_segments WHERE key=$1`, [key]))?.[0] ?? null;
    const sample = await this.ds.query(
      `SELECT user_id, entered_at FROM mazadtn.growth_user_segments WHERE segment_key=$1 ORDER BY entered_at DESC LIMIT 20`,
      [key],
    );
    return { segment: seg, sample };
  }

  /**
   * Recalcul SHADOW de tous les segments. Lecture seule → écrit growth_user_segments +
   * met à jour member_count. Aucune action externe, aucune campagne déclenchée.
   */
  async recalculate(): Promise<{ enabled: boolean; runId: string | null; results: Record<string, number> }> {
    if (!(await this.config.isSegmentationEnabled())) {
      return { enabled: false, runId: null, results: {} };
    }
    const runId = crypto.randomUUID();
    const results: Record<string, number> = {};
    for (const s of this.SEGMENTS) {
      let count = 0;
      try {
        if (s.sql) {
          const rows: Array<{ user_id: string }> = await this.ds.query(s.sql);
          await this.ds.query(`DELETE FROM mazadtn.growth_user_segments WHERE segment_key=$1`, [s.key]);
          for (const r of rows) {
            if (!r.user_id) continue;
            await this.ds.query(
              `INSERT INTO mazadtn.growth_user_segments (segment_key, user_id, run_id) VALUES ($1,$2,$3)`,
              [s.key, r.user_id, runId],
            );
          }
          count = rows.length;
        }
      } catch (e: any) {
        this.logger.warn(`segment ${s.key} calcul échoué (ignoré, monitor-only): ${e?.message}`);
      }
      await this.ds.query(
        `UPDATE mazadtn.growth_segments SET member_count=$2, last_computed_at=NOW(), updated_at=NOW() WHERE key=$1`,
        [s.key, count],
      );
      results[s.key] = count;
    }
    await this.ds.query(
      `INSERT INTO mazadtn.growth_segment_audit (action, segment_key, details) VALUES ('recalculate', 'ALL', $1)`,
      [JSON.stringify({ runId, results })],
    );
    return { enabled: true, runId, results };
  }
}
