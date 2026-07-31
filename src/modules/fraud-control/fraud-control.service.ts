import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { FraudAlert } from './entities/fraud-alert.entity';
import { FraudAlertEvent } from './entities/fraud-alert-event.entity';
import {
  FRAUD_ACTIVE_STATUSES,
  FraudAlertStatus,
  FraudAlertType,
  FraudEventType,
} from './enums/fraud.enums';
import { UpdateFraudStatusDto, AssignFraudDto, FraudCommentDto } from './dto/fraud.dto';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';

export interface FraudActor {
  sub: string;
  role: string;
  email?: string;
  fullName?: string;
}

export interface FraudListFilters {
  status?: string;
  severity?: string;
  type?: string;
  from?: string;
  to?: string;
  userId?: string;
  sellerId?: string;
}

@Injectable()
export class FraudControlService {
  private readonly logger = new Logger(FraudControlService.name);

  constructor(
    @InjectRepository(FraudAlert)
    private readonly alertsRepo: Repository<FraudAlert>,
    @InjectRepository(FraudAlertEvent)
    private readonly eventsRepo: Repository<FraudAlertEvent>,
    private readonly dataSource: DataSource,
    private readonly activityLogs: ActivityLogsService,
  ) {}

  // ───────────────────────── Audit trail ─────────────────────────
  private async audit(action: string, actor: FraudActor, alertId: string, details: string, metadata?: any) {
    try {
      await this.activityLogs.create({
        action: `fraud_${action}`,
        entity: 'fraud_alert',
        entityId: alertId,
        userEmail: actor.email,
        userName: actor.fullName,
        details,
        metadata: { ...(metadata || {}), actorId: actor.sub, actorRole: actor.role },
      });
    } catch (e: any) {
      // Journal best-effort — ne bloque jamais l'action.
      this.logger.warn(`Audit fraud_${action} échoué: ${e?.message}`);
    }
  }

  private async addEvent(
    alertId: string,
    actor: FraudActor,
    eventType: FraudEventType,
    body?: string | null,
    fromStatus?: string | null,
    toStatus?: string | null,
  ) {
    const ev = this.eventsRepo.create({
      alertId,
      eventType,
      actorId: actor.sub,
      actorRole: actor.role,
      actorName: actor.fullName || actor.email || null,
      body: body ?? null,
      fromStatus: fromStatus ?? null,
      toStatus: toStatus ?? null,
    });
    return this.eventsRepo.save(ev);
  }

  private serialize(a: FraudAlert) {
    return {
      id: a.id,
      alertType: a.alertType,
      severity: a.severity,
      status: a.status,
      source: a.source,
      title: a.title,
      description: a.description,
      evidenceJson: a.evidenceJson,
      userId: a.userId,
      sellerId: a.sellerId,
      buyerId: a.buyerId,
      saleId: a.saleId,
      lotId: a.lotId,
      bidId: a.bidId,
      paymentId: a.paymentId,
      assignedTo: a.assignedTo,
      assignedToName: a.assignedToName,
      resolvedBy: a.resolvedBy,
      resolvedByName: a.resolvedByName,
      resolvedAt: a.resolvedAt,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    };
  }

  // ───────────────────────── Summary (KPIs) ─────────────────────────
  async summary() {
    const rows = await this.alertsRepo
      .createQueryBuilder('a')
      .select('a.status', 'status')
      .addSelect('a.severity', 'severity')
      .addSelect('a.alert_type', 'type')
      .addSelect('COUNT(*)', 'count')
      .groupBy('a.status')
      .addGroupBy('a.severity')
      .addGroupBy('a.alert_type')
      .getRawMany();

    const byStatus: Record<string, number> = {};
    const bySeverity: Record<string, number> = {};
    const byType: Record<string, number> = {};
    let total = 0;
    for (const r of rows) {
      const n = parseInt(r.count, 10) || 0;
      total += n;
      byStatus[r.status] = (byStatus[r.status] || 0) + n;
      bySeverity[r.severity] = (bySeverity[r.severity] || 0) + n;
      byType[r.type] = (byType[r.type] || 0) + n;
    }
    const active = FRAUD_ACTIVE_STATUSES.reduce((s, st) => s + (byStatus[st] || 0), 0);

    const criticalActive = await this.alertsRepo
      .createQueryBuilder('a')
      .where('a.severity = :sev', { sev: 'critical' })
      .andWhere('a.status IN (:...st)', { st: FRAUD_ACTIVE_STATUSES })
      .getCount();

    const usersAtRisk = await this.distinctActive('user_id');
    const sellersAtRisk = await this.distinctActive('seller_id', FraudAlertType.SELLER_RISK);
    const suspiciousPayments = await this.alertsRepo
      .createQueryBuilder('a')
      .where('a.alert_type = :t', { t: FraudAlertType.PAYMENT_RISK })
      .andWhere('a.status IN (:...st)', { st: FRAUD_ACTIVE_STATUSES })
      .getCount();

    return {
      total,
      openAlerts: active,
      criticalAlerts: criticalActive,
      usersAtRisk,
      sellersAtRisk,
      suspiciousPayments,
      byStatus,
      bySeverity,
      byType,
    };
  }

  private async distinctActive(col: 'user_id' | 'seller_id', type?: FraudAlertType): Promise<number> {
    const qb = this.alertsRepo
      .createQueryBuilder('a')
      .select(`COUNT(DISTINCT a.${col})`, 'c')
      .where(`a.${col} IS NOT NULL`)
      .andWhere('a.status IN (:...st)', { st: FRAUD_ACTIVE_STATUSES });
    if (type) qb.andWhere('a.alert_type = :t', { t: type });
    const r = await qb.getRawOne();
    return parseInt(r?.c, 10) || 0;
  }

  // ───────────────────────── Liste + détail ─────────────────────────
  async listAlerts(filters: FraudListFilters) {
    const qb = this.alertsRepo.createQueryBuilder('a');
    if (filters.status && filters.status !== 'all') qb.andWhere('a.status = :s', { s: filters.status });
    if (filters.severity && filters.severity !== 'all') qb.andWhere('a.severity = :sv', { sv: filters.severity });
    if (filters.type && filters.type !== 'all') qb.andWhere('a.alert_type = :t', { t: filters.type });
    if (filters.userId) qb.andWhere('(a.user_id = :u OR a.buyer_id = :u OR a.seller_id = :u)', { u: filters.userId });
    if (filters.sellerId) qb.andWhere('a.seller_id = :sl', { sl: filters.sellerId });
    if (filters.from) qb.andWhere('a.created_at >= :from', { from: filters.from });
    if (filters.to) qb.andWhere('a.created_at <= :to', { to: filters.to });

    qb.addSelect(
      `CASE a.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END`,
      'sev_weight',
    )
      .orderBy('sev_weight', 'DESC')
      .addOrderBy('a.created_at', 'DESC')
      .limit(500);

    const alerts = await qb.getMany();
    return alerts.map((a) => this.serialize(a));
  }

  async getAlert(id: string, actor: FraudActor) {
    const alert = await this.alertsRepo.findOne({ where: { id } });
    if (!alert) throw new NotFoundException('Alerte introuvable.');
    const events = await this.eventsRepo.find({ where: { alertId: id }, order: { createdAt: 'ASC' } });
    // Audit : consultation d'alerte journalisée (best-effort).
    await this.audit('alert_view', actor, id, `Consultation alerte ${alert.alertType}`);
    return {
      alert: this.serialize(alert),
      events: events.map((e) => ({
        id: e.id,
        eventType: e.eventType,
        actorName: e.actorName,
        actorRole: e.actorRole,
        body: e.body,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        createdAt: e.createdAt,
      })),
    };
  }

  // ───────────────────────── Actions (jamais destructives) ─────────────────────────
  async setStatus(id: string, actor: FraudActor, dto: UpdateFraudStatusDto) {
    const alert = await this.alertsRepo.findOne({ where: { id } });
    if (!alert) throw new NotFoundException('Alerte introuvable.');
    const prev = alert.status;
    alert.status = dto.status;
    if (dto.status === FraudAlertStatus.RESOLVED || dto.status === FraudAlertStatus.DISMISSED) {
      alert.resolvedBy = actor.sub;
      alert.resolvedByName = actor.fullName || actor.email || null;
      alert.resolvedAt = new Date();
    } else {
      alert.resolvedBy = null;
      alert.resolvedByName = null;
      alert.resolvedAt = null;
    }
    await this.alertsRepo.save(alert);

    const evType =
      dto.status === FraudAlertStatus.RESOLVED
        ? FraudEventType.RESOLVE
        : dto.status === FraudAlertStatus.DISMISSED
        ? FraudEventType.DISMISS
        : FraudEventType.STATUS;
    await this.addEvent(id, actor, evType, dto.note || null, prev, dto.status);
    await this.audit('alert_status', actor, id, `Statut ${prev} → ${dto.status}`, { note: dto.note });
    return this.serialize(alert);
  }

  async assign(id: string, actor: FraudActor, dto: AssignFraudDto) {
    const alert = await this.alertsRepo.findOne({ where: { id } });
    if (!alert) throw new NotFoundException('Alerte introuvable.');
    if (dto.assignedToId) {
      alert.assignedTo = dto.assignedToId;
      alert.assignedToName = dto.assignedToName?.trim() || null;
    } else {
      alert.assignedTo = actor.sub;
      alert.assignedToName = actor.fullName || actor.email || null;
    }
    if (alert.status === FraudAlertStatus.OPEN) alert.status = FraudAlertStatus.INVESTIGATING;
    await this.alertsRepo.save(alert);
    await this.addEvent(id, actor, FraudEventType.ASSIGN, `Assignée à ${alert.assignedToName || alert.assignedTo}`);
    await this.audit('alert_assign', actor, id, `Assignée à ${alert.assignedToName || alert.assignedTo}`);
    return this.serialize(alert);
  }

  async comment(id: string, actor: FraudActor, dto: FraudCommentDto) {
    const alert = await this.alertsRepo.findOne({ where: { id } });
    if (!alert) throw new NotFoundException('Alerte introuvable.');
    const ev = await this.addEvent(id, actor, FraudEventType.COMMENT, dto.body.trim());
    await this.audit('alert_comment', actor, id, 'Commentaire ajouté');
    return {
      id: ev.id,
      eventType: ev.eventType,
      actorName: ev.actorName,
      actorRole: ev.actorRole,
      body: ev.body,
      createdAt: ev.createdAt,
    };
  }

  // ───────────────────────── Profils de risque (indicatifs) ─────────────────────────
  async riskProfile(kind: 'user' | 'buyer' | 'seller', id: string) {
    const alertsAgg = await this.dataSource.query(
      `SELECT status, COUNT(*) c FROM mazadtn.fraud_alerts
       WHERE user_id = $1 OR buyer_id = $1 OR seller_id = $1 GROUP BY status`,
      [id],
    );
    let alertsTotal = 0;
    let alertsActive = 0;
    for (const r of alertsAgg) {
      const n = parseInt(r.c, 10) || 0;
      alertsTotal += n;
      if (FRAUD_ACTIVE_STATUSES.includes(r.status)) alertsActive += n;
    }
    const criticalActive = await this.alertsRepo
      .createQueryBuilder('a')
      .where('(a.user_id = :id OR a.buyer_id = :id OR a.seller_id = :id)', { id })
      .andWhere('a.severity = :sev', { sev: 'critical' })
      .andWhere('a.status IN (:...st)', { st: FRAUD_ACTIVE_STATUSES })
      .getCount();

    const bids = await this.scalar(`SELECT COUNT(*) c FROM mazadtn.bids WHERE bidder_user_id = $1`, [id]);
    const paymentsPaid = await this.scalar(
      `SELECT COUNT(*) c FROM mazadtn.payments WHERE winner_user_id = $1 AND status = 'paid'`,
      [id],
    );
    const paymentsOverdue = await this.scalar(
      `SELECT COUNT(*) c FROM mazadtn.payments WHERE winner_user_id = $1 AND status = 'overdue'`,
      [id],
    );
    const cancellations = await this.scalar(
      `SELECT COUNT(*) c FROM mazadtn.cancellation_requests WHERE requested_by_user_id = $1`,
      [id],
    );
    const reviewAgg = await this.dataSource.query(
      `SELECT AVG(rating_overall) avg, COUNT(*) n FROM mazadtn.seller_reviews WHERE seller_id = $1 AND is_visible = true`,
      [id],
    );
    const avgRating = reviewAgg?.[0]?.avg != null ? Number(Number(reviewAgg[0].avg).toFixed(2)) : null;
    const reviewCount = parseInt(reviewAgg?.[0]?.n, 10) || 0;

    // Score INDICATIF (0-100) — n'entraîne AUCUN blocage automatique.
    let score = 0;
    score += alertsActive * 18 + criticalActive * 25;
    score += paymentsOverdue * 15;
    score += cancellations * 6;
    if (avgRating != null && avgRating < 3 && reviewCount >= 3) score += (3 - avgRating) * 10;
    score = Math.max(0, Math.min(100, Math.round(score)));
    const band = score >= 80 ? 'critical' : score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low';

    return {
      kind,
      subjectId: id,
      alerts: { total: alertsTotal, active: alertsActive, critical: criticalActive },
      bids,
      payments: { paid: paymentsPaid, overdue: paymentsOverdue },
      cancellations,
      reviews: { avgRating, count: reviewCount },
      riskScore: score,
      riskBand: band,
      note: 'Score indicatif — aucune action automatique. À usage d’analyse uniquement.',
    };
  }

  private async scalar(sql: string, params: any[]): Promise<number> {
    const r = await this.dataSource.query(sql, params);
    return parseInt(r?.[0]?.c, 10) || 0;
  }
}
