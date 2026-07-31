import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SecurityDecisionThreshold } from '../entities/security-decision-threshold.entity';
import { ActiveThreshold } from '../security-engine.logic';

/**
 * SPRINT 3 — Chargement des seuils de décision actifs (cache court).
 * Fail-open : en cas d'erreur, retourne [] → decideFromScore renvoie ALLOW.
 */
@Injectable()
export class SecurityThresholdService {
  private readonly logger = new Logger(SecurityThresholdService.name);
  private cache: { thresholds: ActiveThreshold[]; exp: number } | null = null;
  private readonly ttlMs = 30_000;

  constructor(
    @InjectRepository(SecurityDecisionThreshold)
    private readonly repo: Repository<SecurityDecisionThreshold>,
  ) {}

  async getActiveThresholds(): Promise<ActiveThreshold[]> {
    try {
      const now = Date.now();
      if (!this.cache || this.cache.exp <= now) {
        const rows = await this.repo.find({ where: { enabled: true } });
        const thresholds: ActiveThreshold[] = rows.map((t) => ({
          decision: t.decision,
          minScore: t.minScore,
          maxScore: t.maxScore,
          enabled: t.enabled,
          enforcementEnabled: t.enforcementEnabled,
        }));
        this.cache = { thresholds, exp: now + this.ttlMs };
      }
      return this.cache.thresholds;
    } catch (e: any) {
      this.logger.warn(`getActiveThresholds fallback [] : ${e?.message}`);
      return [];
    }
  }

  invalidate(): void {
    this.cache = null;
  }
}
