import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SecurityRiskRule } from '../entities/security-risk-rule.entity';
import { ActiveRule } from '../security-engine.logic';

/**
 * SPRINT 3 — Chargement des règles de risk scoring actives (cache court).
 * Filtre `enabled=true` + (optionnel) par route via `applies_to_routes`.
 * Fail-open : en cas d'erreur, retourne [] (score 0, ne bloque jamais).
 */
@Injectable()
export class SecurityRuleService {
  private readonly logger = new Logger(SecurityRuleService.name);
  private cache: { rows: SecurityRiskRule[]; exp: number } | null = null;
  private readonly ttlMs = 30_000;

  constructor(
    @InjectRepository(SecurityRiskRule)
    private readonly repo: Repository<SecurityRiskRule>,
  ) {}

  async getActiveRules(route?: string): Promise<ActiveRule[]> {
    try {
      const now = Date.now();
      if (!this.cache || this.cache.exp <= now) {
        const rows = await this.repo.find({ where: { enabled: true } });
        this.cache = { rows, exp: now + this.ttlMs };
      }
      let rows = this.cache.rows;
      if (route) {
        rows = rows.filter((r) => {
          const routes = r.appliesToRoutes;
          if (!routes || routes.length === 0) return true; // toutes routes
          return routes.some((p) => route.startsWith(p));
        });
      }
      return rows.map((r) => ({
        code: r.code,
        scoreValue: r.scoreValue,
        enabled: r.enabled,
        severity: r.severity,
        category: r.category,
      }));
    } catch (e: any) {
      this.logger.warn(`getActiveRules fallback [] : ${e?.message}`);
      return [];
    }
  }

  invalidate(): void {
    this.cache = null;
  }
}
