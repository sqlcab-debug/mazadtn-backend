import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { ObservabilityService } from './observability/observability.service';
import { ReplayService } from './replay/replay.service';
import { OutboxService } from './outbox/outbox.service';
import { QueueProducerService } from './queue/queue-producer.service';
import { GrowthConfigService } from './config/growth-config.service';
import { GrowthAuditService, GrowthActor } from './audit/growth-audit.service';
import { SettingsService } from '../settings/settings.service';
import { GenericEvent } from './events/base-event';
import {
  ALL_QUEUES,
  GROWTH_FLAGS,
  GrowthEventType,
  queueFlagKey,
} from './growth.constants';
import {
  ReplayEventDto,
  ReplayPeriodDto,
  ReplayTypeDto,
  SetFlagDto,
} from './dto/growth-admin.dto';

/**
 * Growth Foundations — API d'administration (`/api/admin/growth`).
 * Gardes : JwtAuthGuard + RolesGuard (ADMIN/SUPER_ADMIN). Les MUTATIONS ajoutent
 * MfaEnforcementGuard (MFA obligatoire) + audit systématique.
 * 100 % additif : ne touche à aucun flux métier.
 */
@Controller('admin/growth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class GrowthAdminController {
  private readonly allowedFlagKeys: Set<string>;

  constructor(
    private readonly observability: ObservabilityService,
    private readonly replay: ReplayService,
    private readonly outbox: OutboxService,
    private readonly producer: QueueProducerService,
    private readonly config: GrowthConfigService,
    private readonly settings: SettingsService,
    private readonly audit: GrowthAuditService,
  ) {
    this.allowedFlagKeys = new Set<string>([
      ...Object.values(GROWTH_FLAGS),
      ...ALL_QUEUES.map((q) => queueFlagKey(q)),
    ]);
  }

  private actor(req: any): GrowthActor {
    const u = req.user || {};
    return {
      sub: u.sub || u.id,
      role: String(u.role || '').toLowerCase(),
      email: u.email,
      ip: req.ip || req.headers?.['x-forwarded-for'] || null,
    };
  }

  // ── Observabilité (lecture) ──
  @Get('health')
  health() {
    return this.observability.health();
  }

  @Get('queues')
  async queues() {
    return { active: this.producer.isActive, counts: await this.producer.counts() };
  }

  @Get('outbox')
  async outboxStats() {
    return this.outbox.countByStatus();
  }

  @Get('flags')
  flags() {
    return this.config.snapshot();
  }

  // ── Mutations (MFA + audit) ──
  @Post('flags')
  @UseGuards(MfaEnforcementGuard)
  async setFlag(@Body() dto: SetFlagDto, @Req() req: any) {
    if (!this.allowedFlagKeys.has(dto.key)) {
      throw new BadRequestException(`Flag inconnu : ${dto.key}`);
    }
    await this.settings.set(dto.key, dto.value ? 'true' : 'false');
    this.config.invalidate();
    await this.audit.record('flag_set', this.actor(req), dto.key, { value: dto.value });
    return { ok: true, key: dto.key, value: dto.value };
  }

  @Post('emit-test')
  @UseGuards(MfaEnforcementGuard)
  async emitTest(@Req() req: any) {
    const event = new GenericEvent({
      eventType: GrowthEventType.GROWTH_TEST_PING,
      source: 'growth-admin',
      payload: { ping: true, at: new Date().toISOString() },
    });
    const row = await this.outbox.enqueue(event);
    await this.audit.record('emit_test', this.actor(req), event.metadata.eventId, {
      enqueued: !!row,
    });
    return {
      ok: true,
      enqueued: !!row,
      note: row ? 'Événement de test enfilé dans l\'outbox.' : 'Growth désactivé → no-op (attendu).',
      eventId: event.metadata.eventId,
    };
  }

  // ── Replay (MFA + audit) ──
  @Post('replay/event')
  @UseGuards(MfaEnforcementGuard)
  async replayEvent(@Body() dto: ReplayEventDto, @Req() req: any) {
    const n = await this.replay.replayEvent(dto.eventId);
    await this.audit.record('replay_event', this.actor(req), dto.eventId, { requeued: n });
    return { ok: true, requeued: n };
  }

  @Post('replay/type')
  @UseGuards(MfaEnforcementGuard)
  async replayType(@Body() dto: ReplayTypeDto, @Req() req: any) {
    const n = await this.replay.replayType(dto.eventType);
    await this.audit.record('replay_type', this.actor(req), dto.eventType, { requeued: n });
    return { ok: true, requeued: n };
  }

  @Post('replay/period')
  @UseGuards(MfaEnforcementGuard)
  async replayPeriod(@Body() dto: ReplayPeriodDto, @Req() req: any) {
    const n = await this.replay.replayPeriod(
      new Date(dto.from),
      new Date(dto.to),
      dto.eventType,
    );
    await this.audit.record('replay_period', this.actor(req), dto.eventType ?? 'all', {
      from: dto.from,
      to: dto.to,
      requeued: n,
    });
    return { ok: true, requeued: n };
  }

  @Post('replay/dlq')
  @UseGuards(MfaEnforcementGuard)
  async replayDlq(@Req() req: any) {
    const n = await this.replay.replayDeadLetters();
    await this.audit.record('replay_dlq', this.actor(req), 'DEAD', { requeued: n });
    return { ok: true, requeued: n };
  }
}
