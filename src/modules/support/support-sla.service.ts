import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SUPPORT_SLA_DEFAULTS, slaKeyForPriority } from './enums/support.enums';

/**
 * F1.4 EVOL 4 — Calcul SLA. Lit la table support_sla (fallback sur les défauts).
 * Calcul à l'écriture : due_at à la création, first_response_at à la 1ère réponse.
 */
@Injectable()
export class SupportSlaService {
  private readonly logger = new Logger(SupportSlaService.name);
  constructor(private readonly dataSource: DataSource) {}

  /** Échéance de résolution = création + resolution_delay_hours(priorité). */
  async computeDueAt(priority: string, from: Date = new Date()): Promise<Date> {
    const key = slaKeyForPriority(priority);
    let hours = SUPPORT_SLA_DEFAULTS[key]?.resolution ?? 168;
    try {
      const rows = await this.dataSource.query(
        `SELECT resolution_delay_hours FROM mazadtn.support_sla WHERE priority = $1 LIMIT 1`,
        [key],
      );
      if (rows?.[0]?.resolution_delay_hours != null) hours = Number(rows[0].resolution_delay_hours);
    } catch (e: any) {
      this.logger.warn(`computeDueAt fallback (${key}): ${e?.message}`);
    }
    return new Date(from.getTime() + hours * 3600 * 1000);
  }

  /** Indique si un ticket non résolu a dépassé son échéance. */
  isBreached(dueAt: Date | null | undefined, resolvedAt: Date | null | undefined, now: Date = new Date()): boolean {
    if (!dueAt) return false;
    if (resolvedAt) return false;
    return now.getTime() > new Date(dueAt).getTime();
  }
}
