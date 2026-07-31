import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ALL_RULE_TYPES, AlertChannel, AlertPriority, AlertRuleType } from './growth-alerts.constants';

export interface CreateRuleInput {
  ruleType: string;
  label?: string;
  config?: Record<string, any>;
  channel?: string;
  priority?: string;
}
export interface UpdateRuleInput {
  label?: string;
  config?: Record<string, any>;
  channel?: string;
  priority?: string;
  isActive?: boolean;
}

/**
 * AlertsRulesService — CRUD des règles d'alerte (growth_alert_rules).
 * Les règles sont de simples préférences (aucun envoi). Persistance raw SQL.
 * Chaque mutation est auditée (growth_alert_audit).
 */
@Injectable()
export class AlertsRulesService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private validateType(t?: string): AlertRuleType {
    if (!t || !ALL_RULE_TYPES.includes(t as AlertRuleType)) {
      throw new BadRequestException(`Type de règle invalide. Autorisés : ${ALL_RULE_TYPES.join(', ')}`);
    }
    return t as AlertRuleType;
  }
  private validateChannel(c?: string): string {
    const allowed = Object.values(AlertChannel) as string[];
    return c && allowed.includes(c) ? c : AlertChannel.EMAIL;
  }
  private validatePriority(p?: string): string {
    const allowed = Object.values(AlertPriority) as string[];
    return p && allowed.includes(p) ? p : AlertPriority.P2;
  }

  private async audit(action: string, actorId: string | null, target: string | null, details: any) {
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_alert_audit (action, actor_id, target, details) VALUES ($1,$2,$3,$4)`,
        [action, actorId, target, JSON.stringify(details ?? {})],
      );
    } catch {
      /* non bloquant */
    }
  }

  listForUser(userId: string) {
    return this.ds.query(
      `SELECT id, rule_type, label, config, channel, priority, is_active, created_at, updated_at
       FROM mazadtn.growth_alert_rules WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200`,
      [userId],
    );
  }

  async create(userId: string, dto: CreateRuleInput) {
    const ruleType = this.validateType(dto.ruleType);
    const channel = this.validateChannel(dto.channel);
    const priority = this.validatePriority(dto.priority);
    const rows = await this.ds.query(
      `INSERT INTO mazadtn.growth_alert_rules (user_id, rule_type, label, config, channel, priority)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id, rule_type, label, config, channel, priority, is_active, created_at`,
      [userId, ruleType, dto.label ?? null, JSON.stringify(dto.config ?? {}), channel, priority],
    );
    const rule = rows?.[0];
    await this.audit('alert_rule_create', userId, rule?.id ?? null, { ruleType, channel, priority });
    return rule;
  }

  async update(userId: string, id: string, dto: UpdateRuleInput) {
    const existing = await this.ds.query(
      `SELECT id FROM mazadtn.growth_alert_rules WHERE id=$1 AND user_id=$2`,
      [id, userId],
    );
    if (!existing?.length) throw new NotFoundException('Règle introuvable.');

    const sets: string[] = [];
    const params: any[] = [];
    let i = 1;
    if (dto.label !== undefined) { sets.push(`label=$${i++}`); params.push(dto.label); }
    if (dto.config !== undefined) { sets.push(`config=$${i++}`); params.push(JSON.stringify(dto.config)); }
    if (dto.channel !== undefined) { sets.push(`channel=$${i++}`); params.push(this.validateChannel(dto.channel)); }
    if (dto.priority !== undefined) { sets.push(`priority=$${i++}`); params.push(this.validatePriority(dto.priority)); }
    if (dto.isActive !== undefined) { sets.push(`is_active=$${i++}`); params.push(!!dto.isActive); }
    if (!sets.length) return this.getOne(userId, id);
    sets.push(`updated_at=NOW()`);
    params.push(id, userId);

    const rows = await this.ds.query(
      `UPDATE mazadtn.growth_alert_rules SET ${sets.join(', ')}
       WHERE id=$${i++} AND user_id=$${i}
       RETURNING id, rule_type, label, config, channel, priority, is_active, updated_at`,
      params,
    );
    await this.audit('alert_rule_update', userId, id, { fields: Object.keys(dto) });
    return rows?.[0];
  }

  async getOne(userId: string, id: string) {
    const rows = await this.ds.query(
      `SELECT id, rule_type, label, config, channel, priority, is_active, created_at, updated_at
       FROM mazadtn.growth_alert_rules WHERE id=$1 AND user_id=$2`,
      [id, userId],
    );
    if (!rows?.length) throw new NotFoundException('Règle introuvable.');
    return rows[0];
  }

  async remove(userId: string, id: string) {
    const rows = await this.ds.query(
      `DELETE FROM mazadtn.growth_alert_rules WHERE id=$1 AND user_id=$2 RETURNING id`,
      [id, userId],
    );
    if (!rows?.length) throw new NotFoundException('Règle introuvable.');
    await this.audit('alert_rule_delete', userId, id, {});
    return { deleted: true, id };
  }
}
