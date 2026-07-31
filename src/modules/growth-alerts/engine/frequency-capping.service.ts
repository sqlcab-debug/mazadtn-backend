import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DEFAULT_FREQUENCY_CAPS, FrequencyWindow } from '../growth-alerts.constants';

export interface FrequencyDecision {
  allowed: boolean;
  exceeded: FrequencyWindow[];
  counts: Record<string, number>;
}

/**
 * FrequencyCappingService — jamais plus de X alertes par heure/jour/semaine/mois.
 * Compteurs par fenêtre glissante (table growth_alert_frequency, bucket_key).
 * Caps configurables via growth_preferences (daily/weekly) sinon défauts constants.
 * SHADOW : on incrémente pour SIMULER le rythme réel, mais rien n'est envoyé.
 */
@Injectable()
export class FrequencyCappingService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Clé de bucket déterministe par fenêtre (UTC). */
  static bucketKey(window: FrequencyWindow, d: Date): string {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    const h = String(d.getUTCHours()).padStart(2, '0');
    switch (window) {
      case FrequencyWindow.HOUR:
        return `${y}${m}${day}${h}`;
      case FrequencyWindow.DAY:
        return `${y}${m}${day}`;
      case FrequencyWindow.WEEK: {
        // Semaine ISO approximée (numéro de semaine sur l'année).
        const start = Date.UTC(y, 0, 1);
        const diffDays = Math.floor((d.getTime() - start) / 86400000);
        const week = String(Math.floor(diffDays / 7) + 1).padStart(2, '0');
        return `${y}W${week}`;
      }
      case FrequencyWindow.MONTH:
        return `${y}${m}`;
    }
  }

  /** Caps effectifs (préférences utilisateur si présentes, sinon défauts). */
  private async caps(userId: string): Promise<Record<FrequencyWindow, number>> {
    const c = { ...DEFAULT_FREQUENCY_CAPS };
    try {
      const rows = await this.ds.query(
        `SELECT frequency_cap_daily, frequency_cap_weekly FROM mazadtn.growth_preferences WHERE user_id=$1`,
        [userId],
      );
      const r = rows?.[0];
      if (r?.frequency_cap_daily != null) c[FrequencyWindow.DAY] = Number(r.frequency_cap_daily);
      if (r?.frequency_cap_weekly != null) c[FrequencyWindow.WEEK] = Number(r.frequency_cap_weekly);
    } catch {
      /* défauts */
    }
    return c;
  }

  /** Décision de capping SANS incrémenter (lecture seule). */
  async check(userId: string, now: Date = new Date()): Promise<FrequencyDecision> {
    const caps = await this.caps(userId);
    const windows = Object.values(FrequencyWindow);
    const counts: Record<string, number> = {};
    const exceeded: FrequencyWindow[] = [];
    for (const w of windows) {
      const key = FrequencyCappingService.bucketKey(w, now);
      let count = 0;
      try {
        const rows = await this.ds.query(
          `SELECT count FROM mazadtn.growth_alert_frequency WHERE user_id=$1 AND "window"=$2 AND bucket_key=$3`,
          [userId, w, key],
        );
        count = Number(rows?.[0]?.count ?? 0);
      } catch {
        count = 0;
      }
      counts[w] = count;
      if (count >= caps[w]) exceeded.push(w);
    }
    return { allowed: exceeded.length === 0, exceeded, counts };
  }

  /** Incrémente les compteurs de toutes les fenêtres (après un match éligible). */
  async increment(userId: string, now: Date = new Date()): Promise<void> {
    for (const w of Object.values(FrequencyWindow)) {
      const key = FrequencyCappingService.bucketKey(w, now);
      try {
        await this.ds.query(
          `INSERT INTO mazadtn.growth_alert_frequency (user_id, "window", bucket_key, count, updated_at)
           VALUES ($1,$2,$3,1,NOW())
           ON CONFLICT (user_id, "window", bucket_key)
           DO UPDATE SET count = mazadtn.growth_alert_frequency.count + 1, updated_at = NOW()`,
          [userId, w, key],
        );
      } catch {
        /* non bloquant (shadow) */
      }
    }
  }
}
