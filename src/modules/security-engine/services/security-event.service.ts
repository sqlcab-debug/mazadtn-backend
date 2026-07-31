import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as crypto from 'crypto';
import { SecurityContext, SecurityDecisionResult } from '../dto/security-context';
import { SecurityEvent } from '../entities/security-event.entity';
import { SecurityDecision } from '../entities/security-decision.entity';

/**
 * SPRINT 3 — Journalisation des événements & décisions sécurité.
 * RÈGLE D'OR : ne JAMAIS faire échouer le flux métier si l'écriture échoue
 * (catch + log technique). PII (ip, userAgent) hachée/masquée — jamais en clair.
 */
@Injectable()
export class SecurityEventService {
  private readonly logger = new Logger(SecurityEventService.name);

  constructor(
    @InjectRepository(SecurityEvent)
    private readonly eventRepo: Repository<SecurityEvent>,
    @InjectRepository(SecurityDecision)
    private readonly decisionRepo: Repository<SecurityDecision>,
  ) {}

  private hash(value?: string | null): string | null {
    if (!value) return null;
    return crypto.createHash('sha256').update(String(value)).digest('hex');
  }

  /** Masque une IP : IPv4 a.b.x.x, IPv6 préfixe seul. Jamais l'IP complète. */
  private maskIp(ip?: string | null): string | null {
    if (!ip) return null;
    if (ip.includes('.')) {
      const p = ip.split('.');
      return p.length === 4 ? `${p[0]}.${p[1]}.x.x` : 'x.x.x.x';
    }
    if (ip.includes(':')) {
      const p = ip.split(':');
      return `${p[0]}:${p[1] || ''}::masked`;
    }
    return 'masked';
  }

  /** Enregistre l'événement + la décision (best-effort, jamais bloquant). */
  async record(result: SecurityDecisionResult, context: SecurityContext): Promise<void> {
    try {
      const ipHash = this.hash(context.ip);
      const event = this.eventRepo.create({
        userId: context.userId ?? null,
        role: context.role ?? null,
        ipHash,
        ipMasked: this.maskIp(context.ip),
        country: context.country ?? null,
        userAgentHash: this.hash(context.userAgent),
        route: context.route,
        method: context.method,
        riskScore: result.score,
        eventType: String(context.metadata?.eventType || 'RISK_EVAL'),
        decision: result.decision,
        metadata: {
          reason: result.reason,
          monitorOnly: result.monitorOnly,
          triggeredRules: result.triggeredRules,
        },
      });
      await this.eventRepo.save(event);

      const decision = this.decisionRepo.create({
        userId: context.userId ?? null,
        ipHash,
        route: context.route,
        method: context.method,
        riskScore: result.score,
        decision: result.decision,
        reason: result.reason,
        triggeredRules: { rules: result.triggeredRules } as any,
        enforcementEnabled: result.enforcementEnabled,
        monitorOnly: result.monitorOnly,
      });
      await this.decisionRepo.save(decision);
    } catch (e: any) {
      // NE PAS propager : la journalisation ne doit jamais casser le flux métier.
      this.logger.error(`security event logging failed (non bloquant) : ${e?.message}`);
    }
  }
}
