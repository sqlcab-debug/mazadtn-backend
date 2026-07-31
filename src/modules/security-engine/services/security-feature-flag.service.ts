import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SecurityFeatureFlag } from '../entities/security-feature-flag.entity';

/**
 * SPRINT 3 — Lecture des feature flags sécurité.
 * Précédence : DB > variable d'env > DÉFAUT SÛR (false, sauf security.monitor.enabled).
 * Ne lève jamais : en cas d'erreur, retourne le défaut sûr (fail-open observation).
 */
@Injectable()
export class SecurityFeatureFlagService {
  private readonly logger = new Logger(SecurityFeatureFlagService.name);
  private readonly cache = new Map<string, { value: boolean; exp: number }>();
  private readonly ttlMs = 30_000;

  constructor(
    @InjectRepository(SecurityFeatureFlag)
    private readonly repo: Repository<SecurityFeatureFlag>,
  ) {}

  /** Défaut sûr : seul le monitor est ON par défaut, tout le reste OFF. */
  private safeDefault(key: string): boolean {
    return key === 'security.monitor.enabled';
  }

  async isEnabled(key: string): Promise<boolean> {
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.exp > now) return cached.value;

    let value = this.safeDefault(key);
    try {
      const row = await this.repo.findOne({ where: { key } });
      if (row) {
        value = row.enabled === true;
      } else {
        const envKey = key.replace(/\./g, '_').toUpperCase(); // security.x.y -> SECURITY_X_Y
        const env = process.env[envKey];
        if (env != null) value = env === 'true' || env === '1';
      }
    } catch (e: any) {
      this.logger.warn(`feature flag '${key}' fallback (défaut sûr) : ${e?.message}`);
      value = this.safeDefault(key);
    }
    this.cache.set(key, { value, exp: now + this.ttlMs });
    return value;
  }

  /** Invalide le cache (à appeler après une mutation admin — Sprint 7). */
  invalidate(): void {
    this.cache.clear();
  }
}
