import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { SettingsService } from '../../settings/settings.service';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { GROWTH_FLAGS } from '../../growth-foundations/growth.constants';

export interface GrowthActor {
  sub?: string;
  role?: string;
  email?: string;
  ip?: string | null;
}

/**
 * GrowthGovernanceService — audit de gouvernance (append-only) + KILL SWITCH.
 * Toute opération sensible du Growth Engine passe par `record()`.
 */
@Injectable()
export class GrowthGovernanceService {
  private readonly logger = new Logger('GrowthGovernance');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly settings: SettingsService,
    private readonly config: GrowthConfigService,
  ) {}

  async record(action: string, actor: GrowthActor, target: string | null, details?: Record<string, unknown>): Promise<void> {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_governance_audit (action, actor_id, actor_role, actor_email, target, details, ip, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7, NOW())`,
        [
          action,
          actor?.sub ?? null,
          (actor?.role ?? '').toLowerCase() || null,
          actor?.email ? actor.email.replace(/(.{2}).*(@.*)/, '$1***$2') : null,
          target,
          details ? JSON.stringify(details) : null,
          actor?.ip ?? null,
        ],
      );
    } catch (e: any) {
      this.logger.warn(`audit(${action}) échec: ${e?.message}`);
    }
  }

  /**
   * KILL SWITCH — coupe immédiatement toute action externe.
   * Effet : campaigns OFF, externalCalls OFF, monitorOnly ON. Dashboard read-only conservé.
   */
  async killSwitch(actor: GrowthActor, reason?: string): Promise<Record<string, boolean>> {
    await this.settings.set(GROWTH_FLAGS.CAMPAIGNS, 'false');
    await this.settings.set(GROWTH_FLAGS.EXTERNAL_CALLS, 'false');
    await this.settings.set(GROWTH_FLAGS.TRACKING, 'false');
    await this.settings.set(GROWTH_FLAGS.MONITOR_ONLY, 'true');
    this.config.invalidate();
    await this.record('kill_switch', actor, 'ALL', { reason: reason ?? null });
    this.logger.warn(`KILL SWITCH activé par ${actor?.sub} — campaigns/externalCalls/tracking OFF, monitorOnly ON.`);
    return {
      [GROWTH_FLAGS.CAMPAIGNS]: false,
      [GROWTH_FLAGS.EXTERNAL_CALLS]: false,
      [GROWTH_FLAGS.TRACKING]: false,
      [GROWTH_FLAGS.MONITOR_ONLY]: true,
    };
  }

  recentAudit(limit = 100) {
    return this.ds.query(
      `SELECT action, actor_role, target, details, created_at
       FROM mazadtn.growth_governance_audit ORDER BY created_at DESC LIMIT $1`,
      [Math.min(limit, 500)],
    );
  }
}
