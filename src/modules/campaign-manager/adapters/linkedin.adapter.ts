import { AdPlatform, CampaignAdapter, CampaignPayload, DryRunResult } from './campaign-adapter.interface';
import { DryRunCampaignAdapter } from './dry-run.adapter';

/** Skeleton adapter Linkedin — Phase 2 : publish() BLOQUÉ (EXTERNAL_EXECUTION_DISABLED).
 * Réutilise la validation/dry-run déterministe. Aucun appel réseau, aucune clé requise. */
export class LinkedinCampaignAdapter implements CampaignAdapter {
  readonly platform: AdPlatform = 'LINKEDIN';
  private readonly dry = new DryRunCampaignAdapter();
  validateCampaign(p: CampaignPayload) { return this.dry.validateCampaign(p); }
  buildPayload(input: Omit<CampaignPayload, 'platform'>): CampaignPayload { return { ...input, platform: this.platform }; }
  dryRun(p: CampaignPayload): DryRunResult { return { ...this.dry.dryRun(p), payload: { ...p, platform: this.platform } }; }
  async publish(): Promise<never> { throw new Error('EXTERNAL_EXECUTION_DISABLED'); }
}
