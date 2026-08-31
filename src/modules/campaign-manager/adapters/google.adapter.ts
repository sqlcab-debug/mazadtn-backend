import { AdPlatform, CampaignAdapter, CampaignPayload, DryRunResult } from './campaign-adapter.interface';
import { DryRunCampaignAdapter } from './dry-run.adapter';

/** Skeleton adapter Google — Phase 2 : publish() BLOQUÉ (EXTERNAL_EXECUTION_DISABLED).
 * Réutilise la validation/dry-run déterministe. Aucun appel réseau, aucune clé requise. */
export class GoogleCampaignAdapter implements CampaignAdapter {
  readonly platform: AdPlatform = 'GOOGLE_ADS';
  private readonly dry = new DryRunCampaignAdapter();
  validateCampaign(p: CampaignPayload) { return this.dry.validateCampaign(p); }
  buildPayload(input: Omit<CampaignPayload, 'platform'>): CampaignPayload { return { ...input, platform: this.platform }; }
  dryRun(p: CampaignPayload): DryRunResult { return { ...this.dry.dryRun(p), payload: { ...p, platform: this.platform } }; }
  async publish(): Promise<never> { throw new Error('EXTERNAL_EXECUTION_DISABLED'); }
}
