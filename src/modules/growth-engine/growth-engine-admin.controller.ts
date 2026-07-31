import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { GrowthRegistryService } from './registry/growth-registry.service';
import { ConsentService } from './consent/consent.service';
import { SegmentationService } from './segmentation/segmentation.service';
import { CampaignsService } from './campaigns/campaigns.service';
import { TrackingService } from './tracking/tracking.service';
import { ProductFeedService } from './product-feed/product-feed.service';
import { DashboardService } from './dashboard/dashboard.service';
import { GrowthGovernanceService, GrowthActor } from './governance/growth-governance.service';
import { GrowthWiringService } from './wiring/growth-wiring.service';
import { OutboxService } from '../growth-foundations/outbox/outbox.service';
import { CreateCampaignDto, KillSwitchDto, UpdateCampaignDto } from './dto/growth-engine.dto';

/**
 * Growth Engine — API d'administration (`/api/admin/growth/*`).
 * Gardes : JwtAuthGuard + RolesGuard (ADMIN/SUPER_ADMIN). Mutations : +MfaEnforcementGuard + audit.
 * Read-only pour dashboard/registres/consents. Aucune action externe.
 */
@Controller('admin/growth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class GrowthEngineAdminController {
  constructor(
    private readonly registry: GrowthRegistryService,
    private readonly consent: ConsentService,
    private readonly segmentation: SegmentationService,
    private readonly campaigns: CampaignsService,
    private readonly tracking: TrackingService,
    private readonly feed: ProductFeedService,
    private readonly dashboard: DashboardService,
    private readonly governance: GrowthGovernanceService,
    private readonly wiring: GrowthWiringService,
    private readonly outbox: OutboxService,
  ) {}

  private actor(req: any): GrowthActor {
    const u = req.user || {};
    return { sub: u.sub || u.id, role: String(u.role || '').toLowerCase(), email: u.email, ip: req.ip || req.headers?.['x-forwarded-for'] || null };
  }

  // ── Registres (lecture) ──
  @Get('registry/schemas') schemas() { return this.registry.listSchemas(); }
  @Get('registry/versions') versions() { return this.registry.listVersions(); }
  @Get('registry/priority') priority() { return this.registry.listPriority(); }
  @Get('registry/kpis') kpis() { return this.registry.listKpis(); }

  // ── Consentements (lecture agrégée, jamais de PII) ──
  @Get('consents') consents() { return this.consent.adminSummary(); }

  // ── Segmentation ──
  @Get('segments') segments() { return this.segmentation.list(); }
  @Get('segments/:id') segment(@Param('id') id: string) { return this.segmentation.getOne(id); }
  @Post('segments/recalculate')
  @UseGuards(MfaEnforcementGuard)
  async recalc(@Req() req: any) {
    const r = await this.segmentation.recalculate();
    await this.governance.record('segment_recalculate', this.actor(req), 'ALL', { enabled: r.enabled, runId: r.runId });
    return r;
  }

  // ── Campagnes (skeleton) ──
  @Get('campaigns') listCampaigns() { return this.campaigns.list(); }
  @Get('campaigns/:id') getCampaign(@Param('id') id: string) { return this.campaigns.getOne(id); }
  @Post('campaigns')
  @UseGuards(MfaEnforcementGuard)
  async createCampaign(@Body() dto: CreateCampaignDto, @Req() req: any) {
    const c = await this.campaigns.create(dto, this.actor(req).sub);
    await this.governance.record('campaign_create', this.actor(req), c.id, { name: dto.name });
    return c;
  }
  @Patch('campaigns/:id')
  @UseGuards(MfaEnforcementGuard)
  async updateCampaign(@Param('id') id: string, @Body() dto: UpdateCampaignDto, @Req() req: any) {
    const c = await this.campaigns.update(id, dto, this.actor(req).sub);
    await this.governance.record('campaign_update', this.actor(req), id, { status: dto.status });
    return c;
  }
  @Post('campaigns/:id/pause')
  @UseGuards(MfaEnforcementGuard)
  async pauseCampaign(@Param('id') id: string, @Req() req: any) {
    const r = await this.campaigns.pause(id, this.actor(req).sub);
    await this.governance.record('campaign_pause', this.actor(req), id, {});
    return r;
  }
  @Post('campaigns/:id/shadow-test')
  @UseGuards(MfaEnforcementGuard)
  async shadowTest(@Param('id') id: string, @Req() req: any) {
    const r = await this.campaigns.shadowTest(id);
    await this.governance.record('campaign_shadow_test', this.actor(req), id, { recipients: r.recipients });
    return r;
  }

  // ── Tracking (lecture) ──
  @Get('tracking/events') trackingEvents() { return this.tracking.listEvents(); }
  @Get('tracking/health') trackingHealth() { return this.tracking.health(); }

  // ── Product feed ──
  @Get('product-feed/status') feedStatus() { return this.feed.status(); }
  @Post('product-feed/generate-shadow')
  @UseGuards(MfaEnforcementGuard)
  async feedGenerate(@Req() req: any) {
    const r = await this.feed.generateShadow();
    await this.governance.record('feed_generate_shadow', this.actor(req), null, { items: r.items });
    return r;
  }

  // ── Dashboard (read-only) ──
  @Get('dashboard/overview') dashOverview() { return this.dashboard.overview(); }
  @Get('dashboard/events') dashEvents() { return this.dashboard.events(); }
  @Get('dashboard/segments') dashSegments() { return this.dashboard.segments(); }
  @Get('dashboard/campaigns') dashCampaigns() { return this.dashboard.campaigns(); }
  @Get('dashboard/consents') dashConsents() { return this.dashboard.consentsSummary(); }
  @Get('dashboard/kpis') dashKpis() { return this.dashboard.kpis(); }
  @Get('dashboard/health') dashHealth() { return this.dashboard.overview(); }

  // ── Wiring / Shadow (observabilité G1.0) ──
  @Get('wiring/stats')
  async wiringStats() {
    return {
      wiring: this.wiring.getStats(),
      outbox: await this.outbox.countByStatus(),
      shadowEvents: (await this.outbox.repository.manager.query(
        `SELECT event_type, COUNT(*) AS n FROM mazadtn.growth_tracking_events WHERE destination='INTERNAL_ANALYTICS' GROUP BY event_type ORDER BY n DESC LIMIT 30`,
      )),
    };
  }

  // ── Governance / Kill Switch ──
  @Get('governance/audit') govAudit() { return this.governance.recentAudit(); }
  @Post('governance/kill-switch')
  @UseGuards(MfaEnforcementGuard)
  killSwitch(@Body() dto: KillSwitchDto, @Req() req: any) {
    return this.governance.killSwitch(this.actor(req), dto.reason);
  }
}
