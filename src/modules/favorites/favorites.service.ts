import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { emitGrowth } from '../../common/growth-events';
import { GrowthEventType } from '../growth-foundations/growth.constants';

/**
 * FavoritesService — Phase 0.5. Favoris serveur (follow/unfollow de lots).
 *
 * Gated `growth.favorites.enabled` (OFF par défaut → endpoints inertes). Soft delete
 * (re-add possible). Émet `lot.favorited` / `lot.unfavorited` (signaux first-party pour
 * le graphe d'intérêts). AUCUN appel externe. N'altère aucune donnée métier lot.
 */
@Injectable()
export class FavoritesService {
  private readonly logger = new Logger('Favorites');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly events: EventEmitter2,
  ) {}

  private async enabled(): Promise<boolean> {
    try {
      return await this.config.isFavoritesEnabled();
    } catch {
      return false;
    }
  }

  /** Ajoute (ou réactive) un favori. Idempotent. */
  async add(
    userId: string,
    lotId: string,
    source = 'lot_detail',
  ): Promise<{ enabled: boolean; favorited: boolean }> {
    if (!(await this.enabled())) return { enabled: false, favorited: false };
    if (!userId || !lotId) return { enabled: true, favorited: false };
    // Réactive un favori soft-deleted, sinon insère. Unicité sur (user,lot) actif.
    await this.ds.query(
      `INSERT INTO mazadtn.lot_favorites (user_id, lot_id, source)
       VALUES ($1,$2,$3)
       ON CONFLICT (user_id, lot_id) WHERE deleted_at IS NULL DO NOTHING`,
      [userId, lotId, String(source).slice(0, 40)],
    );
    // Cas où une ligne soft-deleted existait : la réactiver.
    await this.ds.query(
      `UPDATE mazadtn.lot_favorites SET deleted_at = NULL, created_at = NOW()
       WHERE user_id = $1 AND lot_id = $2 AND deleted_at IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM mazadtn.lot_favorites f2
           WHERE f2.user_id = $1 AND f2.lot_id = $2 AND f2.deleted_at IS NULL
         )`,
      [userId, lotId],
    );
    emitGrowth(this.events, GrowthEventType.LOT_FAVORITED, { lotId }, userId);
    return { enabled: true, favorited: true };
  }

  /** Retire un favori (soft delete). Idempotent. */
  async remove(
    userId: string,
    lotId: string,
  ): Promise<{ enabled: boolean; favorited: boolean }> {
    if (!(await this.enabled())) return { enabled: false, favorited: false };
    if (!userId || !lotId) return { enabled: true, favorited: false };
    await this.ds.query(
      `UPDATE mazadtn.lot_favorites SET deleted_at = NOW()
       WHERE user_id = $1 AND lot_id = $2 AND deleted_at IS NULL`,
      [userId, lotId],
    );
    emitGrowth(this.events, GrowthEventType.LOT_UNFAVORITED, { lotId }, userId);
    return { enabled: true, favorited: false };
  }

  /** Liste des lot_id favoris actifs de l'utilisateur. */
  async list(userId: string): Promise<{ enabled: boolean; lotIds: string[] }> {
    if (!(await this.enabled())) return { enabled: false, lotIds: [] };
    if (!userId) return { enabled: true, lotIds: [] };
    const rows = await this.ds.query(
      `SELECT lot_id FROM mazadtn.lot_favorites
       WHERE user_id = $1 AND deleted_at IS NULL
       ORDER BY created_at DESC`,
      [userId],
    );
    return { enabled: true, lotIds: rows.map((r: any) => String(r.lot_id)) };
  }

  /** Fusion idempotente des favoris locaux (anonyme → connecté). Ne supprime rien. */
  async merge(
    userId: string,
    lotIds: string[],
  ): Promise<{ enabled: boolean; merged: number }> {
    if (!(await this.enabled())) return { enabled: false, merged: 0 };
    if (!userId || !Array.isArray(lotIds) || !lotIds.length)
      return { enabled: true, merged: 0 };
    let merged = 0;
    for (const raw of lotIds.slice(0, 500)) {
      const lotId = String(raw || '').trim();
      if (!/^[0-9a-fA-F-]{16,64}$/.test(lotId)) continue; // UUID plausible
      try {
        const r = await this.add(userId, lotId, 'merge_local');
        if (r.favorited) merged++;
      } catch {
        /* fail-open par item */
      }
    }
    return { enabled: true, merged };
  }
}
