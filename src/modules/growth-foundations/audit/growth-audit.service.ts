import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface GrowthActor {
  sub?: string;
  role?: string;
  email?: string;
  ip?: string | null;
}

/**
 * GrowthAuditService — journalise TOUTE opération admin sensible du Growth
 * (bascule de flag, replay, emit-test) dans `growth_ops_audit`. Append-only,
 * best-effort (ne bloque jamais l'action). Aucune PII sensible (email tronqué).
 */
@Injectable()
export class GrowthAuditService {
  private readonly logger = new Logger('GrowthAudit');

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async record(
    action: string,
    actor: GrowthActor,
    target: string | null,
    details?: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_ops_audit
           (action, actor_id, actor_role, actor_email, target, details, ip, created_at)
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
}
