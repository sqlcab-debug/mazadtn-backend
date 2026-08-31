/** Phase 2 — Port adapter plateforme. `publish()` techniquement BLOQUÉ pendant Phase 2. */
export type AdPlatform = 'META' | 'GOOGLE_ADS' | 'TIKTOK' | 'LINKEDIN' | 'DRY_RUN';

export interface CampaignPayload {
  platform: AdPlatform;
  campaignName: string;
  objective: string;
  budget: { currency: string; totalTnd: number; dailyTnd?: number | null };
  schedule: { runAt: string | null; phase: string }[];
  creatives: { channel: string; language: string; variant: string; fields: Record<string, unknown> }[];
  audience: Record<string, unknown>;
  destinationUrl: string;
  utm: Record<string, string>;
}

export interface DryRunResult {
  wouldCreateCampaign: boolean;
  wouldCreateAdset: boolean;
  wouldUploadCreative: boolean;
  wouldSpendTnd: number; // simulation informative — AUCUNE dépense réelle
  validation: { valid: boolean; issues: string[] };
  payload: CampaignPayload;
  note: string;
}

export interface CampaignAdapter {
  readonly platform: AdPlatform;
  validateCampaign(payload: CampaignPayload): { valid: boolean; issues: string[] };
  buildPayload(input: Omit<CampaignPayload, 'platform'>): CampaignPayload;
  dryRun(payload: CampaignPayload): DryRunResult;
  /** Publication réelle — INTERDITE en Phase 2 : lève EXTERNAL_EXECUTION_DISABLED. */
  publish(payload: CampaignPayload): Promise<never>;
}
