import { Injectable } from '@nestjs/common';
import { SecurityContext } from '../dto/security-context';
import { decideFromScore } from '../security-engine.logic';
import { SecurityFeatureFlagService } from './security-feature-flag.service';
import { SecurityThresholdService } from './security-threshold.service';

/**
 * SPRINT 3 — Conversion score → décision via les seuils configurés.
 * Respecte le master flag `security.enforcement.enabled` (OFF en V1) : tant qu'il
 * est false, `enforcementEnabled=false` quel que soit le seuil → monitorOnly=true.
 */
@Injectable()
export class SecurityDecisionService {
  constructor(
    private readonly thresholdService: SecurityThresholdService,
    private readonly flagService: SecurityFeatureFlagService,
  ) {}

  async decide(
    score: number,
    context: SecurityContext,
  ): Promise<{ decision: string; enforcementEnabled: boolean; monitorOnly: boolean; reason: string }> {
    const thresholds = await this.thresholdService.getActiveThresholds();
    const enforcementMaster = await this.flagService.isEnabled('security.enforcement.enabled');
    return decideFromScore(score, thresholds, {
      enforcementMaster,
      whitelisted: context.whitelisted === true,
    });
  }
}
