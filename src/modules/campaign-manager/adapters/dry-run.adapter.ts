import { AdPlatform, CampaignAdapter, CampaignPayload, DryRunResult } from './campaign-adapter.interface';

/** Champs créatif requis minimaux par canal (connus). Sinon N/A (non inventé). */
function validatePayload(p: CampaignPayload): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  if (!p.campaignName) issues.push('nom de campagne manquant');
  if (!p.objective) issues.push('objectif manquant');
  if (!(p.budget?.totalTnd > 0)) issues.push('budget total invalide');
  if (String(p.budget?.currency).toUpperCase() !== 'TND') issues.push('devise ≠ TND');
  if (!p.creatives?.length) issues.push('aucun créatif');
  if (!p.destinationUrl || !/^https:\/\/(www\.)?mazadtn\.com\//.test(p.destinationUrl)) issues.push('URL de destination non MazadTN');
  if (!p.utm || !p.utm.utm_campaign) issues.push('UTM manquants');
  return { valid: issues.length === 0, issues };
}

/**
 * DryRunCampaignAdapter — DÉTERMINISTE, aucun réseau. Simule la publication.
 * `wouldSpendTnd` est informatif : AUCUNE dépense réelle.
 */
export class DryRunCampaignAdapter implements CampaignAdapter {
  readonly platform: AdPlatform = 'DRY_RUN';

  validateCampaign(payload: CampaignPayload) { return validatePayload(payload); }

  buildPayload(input: Omit<CampaignPayload, 'platform'>): CampaignPayload {
    return { platform: 'DRY_RUN', ...input };
  }

  dryRun(payload: CampaignPayload): DryRunResult {
    const validation = validatePayload(payload);
    return {
      wouldCreateCampaign: validation.valid,
      wouldCreateAdset: validation.valid,
      wouldUploadCreative: validation.valid && payload.creatives.length > 0,
      wouldSpendTnd: 0, // dry-run : rien n'est dépensé
      validation,
      payload,
      note: 'DRY RUN — rien n\'est publié, aucune dépense.',
    };
  }

  async publish(): Promise<never> {
    throw new Error('EXTERNAL_EXECUTION_DISABLED');
  }
}
