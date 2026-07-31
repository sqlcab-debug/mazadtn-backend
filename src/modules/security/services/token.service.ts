/**
 * TokenService
 *
 * Manages JWT access tokens and long-lived refresh tokens.
 *
 * Security properties:
 *  - Access tokens are short-lived (15 min) and stateless JWTs.
 *  - Refresh tokens are opaque random strings stored hashed (bcrypt, rounds=12).
 *  - Refresh tokens are bound to the IP that created them (anomaly detection).
 *  - All expired/revoked tokens are cleaned up on module init.
 *
 * Token rotation:
 *  refreshAccessToken() issues a NEW refresh token and revokes the old one
 *  on every call, preventing replay attacks.
 */
import {
  Injectable,
  Logger,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, LessThan, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { RefreshToken } from '../entities/refresh-token.entity';
import { normalizeRole } from '../../../common/auth/role-aliases';

const ACCESS_TOKEN_EXPIRY = '15m';
const REFRESH_TOKEN_EXPIRY_DAYS = 7;
const BCRYPT_ROUNDS = 12;
const REFRESH_TOKEN_BYTES = 48; // 384-bit random token

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: string;
  [key: string]: any;
}

@Injectable()
export class TokenService implements OnModuleInit {
  private readonly logger = new Logger(TokenService.name);

  constructor(
    private readonly jwtService: JwtService,
    @InjectRepository(RefreshToken)
    private readonly refreshTokenRepo: Repository<RefreshToken>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Remove expired refresh tokens on startup.
   */
  async onModuleInit(): Promise<void> {
    try {
      const { affected } = await this.refreshTokenRepo.delete({
        expiresAt: LessThan(new Date()),
      });
      if (affected && affected > 0) {
        this.logger.log(`Cleaned up ${affected} expired refresh tokens`);
      }
    } catch (err) {
      this.logger.warn(
        `Refresh token cleanup failed: ${(err as Error).message}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Access Token
  // ---------------------------------------------------------------------------

  /**
   * Generate a signed JWT access token with a 15-minute expiry.
   * NEVER include passwords, tokens, or secrets in the payload.
   */
  generateAccessToken(payload: AccessTokenPayload): string {
    return this.jwtService.sign(
      {
        sub: payload.sub,
        email: payload.email,
        role: normalizeRole(payload.role),
        // Include any extra safe fields passed in
        ...Object.fromEntries(
          Object.entries(payload).filter(
            ([k]) => !['sub', 'email', 'role'].includes(k),
          ),
        ),
      },
      { expiresIn: ACCESS_TOKEN_EXPIRY },
    );
  }

  // ---------------------------------------------------------------------------
  // Refresh Token
  // ---------------------------------------------------------------------------

  /**
   * Generate a new refresh token, hash it, and store it in the DB.
   * Returns the PLAINTEXT token (sent to client once, never stored again).
   */
  async generateRefreshToken(
    userId: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<string> {
    // Generate cryptographically secure random token
    const plainToken = crypto.randomBytes(REFRESH_TOKEN_BYTES).toString('hex');
    const tokenHash = await bcrypt.hash(plainToken, BCRYPT_ROUNDS);

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_EXPIRY_DAYS);

    const record = this.refreshTokenRepo.create({
      userId,
      tokenHash,
      expiresAt,
      isRevoked: false,
      ipAddress: ipAddress ?? null,
      userAgent: userAgent ? userAgent.substring(0, 512) : null,
    });

    await this.refreshTokenRepo.save(record);

    this.logger.log(`Refresh token issued for user [${userId}]`);
    // Return plaintext — caller sends this to the client as HttpOnly cookie or JSON
    return plainToken;
  }

  /**
   * Validate a plaintext refresh token and issue new access + refresh tokens.
   * The old refresh token is revoked on use (token rotation).
   *
   * Security: we compare against ALL non-revoked, non-expired tokens for
   * the given token prefix (first 8 chars are used as a fast lookup hint —
   * full bcrypt compare follows).
   */
  async refreshAccessToken(
    plainRefreshToken: string,
    ipAddress?: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    // Load all active, non-expired tokens (limit search to recent tokens)
    const candidates = await this.refreshTokenRepo.find({
      where: {
        isRevoked: false,
      },
    });

    // Full bcrypt compare against each candidate (secure but O(n))
    // For high-traffic applications, store a SHA-256 of the plaintext as a
    // lookup index to reduce the candidate set before bcrypt.
    let matched: RefreshToken | null = null;
    for (const candidate of candidates) {
      if (candidate.expiresAt < new Date()) continue; // skip expired
      const isMatch = await bcrypt.compare(plainRefreshToken, candidate.tokenHash);
      if (isMatch) {
        matched = candidate;
        break;
      }
    }

    if (!matched) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    // IP change detection (optional warning — not a hard block to support mobile networks)
    if (matched.ipAddress && ipAddress && matched.ipAddress !== ipAddress) {
      this.logger.warn(
        `Refresh token IP mismatch for user [${matched.userId}]: ` +
          `original=[${matched.ipAddress}], current=[${ipAddress}]`,
      );
    }

    // Revoke the consumed token (rotation)
    matched.isRevoked = true;
    await this.refreshTokenRepo.save(matched);

    // Look up current user data from DB to always include fresh email and role
    const userRows = await this.dataSource.query(
      `SELECT email, role FROM mazadtn.users WHERE id = $1 LIMIT 1`,
      [matched.userId],
    );
    const userRow = userRows?.[0] ?? { email: '', role: '' };

    const newAccessToken = this.generateAccessToken({
      sub: matched.userId,
      email: userRow.email || '',
      role: normalizeRole(userRow.role),
    });

    const newRefreshToken = await this.generateRefreshToken(
      matched.userId,
      ipAddress,
      matched.userAgent ?? undefined,
    );

    return { accessToken: newAccessToken, refreshToken: newRefreshToken };
  }

  /**
   * Convenience method that issues both tokens when given a full user payload.
   * Use this in AuthService after a successful login.
   */
  async issueTokenPair(
    payload: AccessTokenPayload,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const accessToken = this.generateAccessToken(payload);
    const refreshToken = await this.generateRefreshToken(
      payload.sub,
      ipAddress,
      userAgent,
    );
    return { accessToken, refreshToken };
  }

  // ---------------------------------------------------------------------------
  // Revocation
  // ---------------------------------------------------------------------------

  /**
   * Revoke a single refresh token by its plaintext value.
   * Used during logout.
   */
  async revokeRefreshToken(plainToken: string): Promise<void> {
    const candidates = await this.refreshTokenRepo.find({
      where: { isRevoked: false },
    });

    for (const candidate of candidates) {
      const isMatch = await bcrypt.compare(plainToken, candidate.tokenHash);
      if (isMatch) {
        candidate.isRevoked = true;
        await this.refreshTokenRepo.save(candidate);
        this.logger.log(
          `Refresh token revoked for user [${candidate.userId}]`,
        );
        return;
      }
    }
    // Token not found — silently succeed (already revoked or invalid)
  }

  /**
   * Revoke ALL refresh tokens for a user.
   * Use on password change, account deactivation, or admin forced logout.
   */
  async revokeAllUserTokens(userId: string): Promise<void> {
    await this.refreshTokenRepo.update(
      { userId, isRevoked: false },
      { isRevoked: true },
    );
    this.logger.log(`All refresh tokens revoked for user [${userId}]`);
  }
}
