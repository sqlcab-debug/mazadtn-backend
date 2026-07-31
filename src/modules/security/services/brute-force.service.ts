/**
 * BruteForceService
 *
 * Manages brute-force protection records in the brute_force_tracking table.
 * Called by BruteForceGuard (pre-login check) and AuthService (post-login outcome).
 *
 * Configuration:
 *   MAX_ATTEMPTS  = 5  (within the tracking window)
 *   WINDOW_MIN    = 15 (minutes — if last attempt is older, counter resets)
 *   BLOCK_MIN     = 30 (minutes — how long the block lasts)
 */
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { BruteForce } from '../entities/brute-force.entity';

const MAX_ATTEMPTS = 5;
const WINDOW_MINUTES = 15;
const BLOCK_MINUTES = 30;

@Injectable()
export class BruteForceService implements OnModuleInit {
  private readonly logger = new Logger(BruteForceService.name);

  constructor(
    @InjectRepository(BruteForce)
    private readonly repo: Repository<BruteForce>,
  ) {}

  /**
   * Runs on application start — removes stale records that are no longer relevant.
   * A record is stale if it was last seen more than BLOCK_MINUTES ago and is not
   * currently blocking the identifier.
   */
  async onModuleInit(): Promise<void> {
    try {
      const threshold = new Date(
        Date.now() - BLOCK_MINUTES * 2 * 60 * 1000, // 2× block window to be safe
      );
      const { affected } = await this.repo.delete({
        lastAttemptAt: LessThan(threshold),
      });
      if (affected && affected > 0) {
        this.logger.log(`Cleaned up ${affected} stale brute-force records`);
      }
    } catch (err) {
      // Non-fatal — do not crash the app if cleanup fails
      this.logger.warn(`BruteForce cleanup failed: ${(err as Error).message}`);
    }
  }

  /**
   * Record a failed authentication attempt for the given identifier.
   * - If no existing record, creates one with attempts = 1.
   * - If the last attempt was outside the window, resets the counter.
   * - If attempts reach MAX_ATTEMPTS, sets blockedUntil.
   */
  async recordAttempt(identifier: string): Promise<void> {
    const now = new Date();
    const windowCutoff = new Date(now.getTime() - WINDOW_MINUTES * 60 * 1000);

    let record = await this.repo.findOne({ where: { identifier } });

    if (!record) {
      record = this.repo.create({
        identifier,
        attempts: 0,
        lastAttemptAt: null,
        blockedUntil: null,
      });
    }

    // Reset counter if the last attempt was outside the tracking window
    if (record.lastAttemptAt && record.lastAttemptAt < windowCutoff) {
      record.attempts = 0;
      record.blockedUntil = null;
    }

    record.attempts += 1;
    record.lastAttemptAt = now;

    if (record.attempts >= MAX_ATTEMPTS) {
      record.blockedUntil = new Date(now.getTime() + BLOCK_MINUTES * 60 * 1000);
      this.logger.warn(
        `Identifier [${identifier}] blocked until ${record.blockedUntil.toISOString()} ` +
          `after ${record.attempts} failed attempts`,
      );
    }

    await this.repo.save(record);
  }

  /**
   * Check whether the given identifier is currently blocked.
   * Returns { blocked: true, remainingMinutes } if blocked,
   * or { blocked: false } otherwise.
   */
  async isBlocked(
    identifier: string,
  ): Promise<{ blocked: boolean; remainingMinutes?: number }> {
    const record = await this.repo.findOne({ where: { identifier } });

    if (!record || !record.blockedUntil) {
      return { blocked: false };
    }

    const now = new Date();
    if (record.blockedUntil > now) {
      const remainingMs = record.blockedUntil.getTime() - now.getTime();
      const remainingMinutes = Math.ceil(remainingMs / 60_000);
      return { blocked: true, remainingMinutes };
    }

    // Block has expired — clean it up lazily
    await this.resetAttempts(identifier);
    return { blocked: false };
  }

  /**
   * Reset the attempt counter for the given identifier.
   * Called after a successful login to clear the brute-force state.
   */
  async resetAttempts(identifier: string): Promise<void> {
    await this.repo.delete({ identifier });
  }
}
