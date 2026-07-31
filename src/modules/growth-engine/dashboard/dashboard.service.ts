import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../../growth-foundations/config/growth-config.service';
import { ConsentService } from '../consent/consent.service';

/**
 * DashboardService — agrégats read-only du Growth Engine (aucune écriture).
 */
@Injectable()
export class DashboardService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
    private readonly consent: ConsentService,
  ) {}

  private async count(sql: string): Promise<number> {
    try {
      const r = await this.ds.query(sql);
      return Number(r?.[0]?.n ?? 0);
    } catch {
      return 0;
    }
  }

  async overview() {
    const [flags, consents] = await Promise.all([this.config.snapshot(), this.consent.adminSummary()]);
    return {
      timestamp: new Date().toISOString(),
      flags: {
        engine: flags['growth.engine.enabled'],
        consent: flags['growth.consent.enabled'],
        segmentation: flags['growth.segmentation.enabled'],
        campaigns: flags['growth.campaigns.enabled'],
        tracking: flags['growth.tracking.enabled'],
        productFeed: flags['growth.productFeed.enabled'],
        externalCalls: flags['growth.externalCalls.enabled'],
        monitorOnly: flags['growth.monitorOnly'],
      },
      counts: {
        segments: await this.count(`SELECT COUNT(*) n FROM mazadtn.growth_segments`),
        segmentMembers: await this.count(`SELECT COUNT(*) n FROM mazadtn.growth_user_segments`),
        campaigns: await this.count(`SELECT COUNT(*) n FROM mazadtn.growth_campaigns`),
        trackingEvents: await this.count(`SELECT COUNT(*) n FROM mazadtn.growth_tracking_events`),
        feedItems: await this.count(`SELECT COUNT(*) n FROM mazadtn.growth_product_feed_items`),
        kpis: await this.count(`SELECT COUNT(*) n FROM mazadtn.growth_kpis`),
        eventSchemas: await this.count(`SELECT COUNT(*) n FROM mazadtn.growth_event_schemas`),
        consentTotal: consents.total,
      },
      consents,
    };
  }

  events() {
    return this.ds.query(`SELECT event_type, version, status, is_pii_safe FROM mazadtn.growth_event_schemas ORDER BY event_type`);
  }
  segments() {
    return this.ds.query(`SELECT key, label, member_count, mode, last_computed_at FROM mazadtn.growth_segments ORDER BY member_count DESC`);
  }
  campaigns() {
    return this.ds.query(`SELECT id, name, status, channel, segment_key FROM mazadtn.growth_campaigns ORDER BY created_at DESC LIMIT 100`);
  }
  kpis() {
    return this.ds.query(`SELECT key, label, category, unit, is_placeholder FROM mazadtn.growth_kpis ORDER BY category, key`);
  }
  consentsSummary() {
    return this.consent.adminSummary();
  }
}
