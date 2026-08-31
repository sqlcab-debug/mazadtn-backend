/**
 * Phase 1 — Validation de sortie structurée. Une sortie invalide n'est JAMAIS persistée
 * comme exploitable : le provider renvoie status='INVALID'. Pas de parsing regex fragile.
 */
import { AIGenerationType } from './ai-provider.types';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

const isArr = (v: any) => Array.isArray(v);
const isStr = (v: any) => typeof v === 'string';

export function validateOutput(type: AIGenerationType, data: any): ValidationResult {
  const errors: string[] = [];
  const need = (cond: boolean, msg: string) => { if (!cond) errors.push(msg); };
  if (data == null || typeof data !== 'object') {
    return { valid: false, errors: ['sortie non-objet'] };
  }
  switch (type) {
    case AIGenerationType.LOT_ANALYSIS:
      need(isStr(data.summary), 'summary manquant');
      need(isArr(data.sellingPoints), 'sellingPoints[] manquant');
      need(isArr(data.missingInformation), 'missingInformation[] manquant');
      need(isArr(data.targetProfiles), 'targetProfiles[] manquant');
      need(isArr(data.recommendedChannels), 'recommendedChannels[] manquant');
      need(['LOW', 'MEDIUM', 'HIGH'].includes(data.confidence), 'confidence invalide');
      break;
    case AIGenerationType.MARKETING_CONTENT:
    case AIGenerationType.SEO_CONTENT:
      need(isStr(data.channel), 'channel manquant');
      need(isStr(data.language), 'language manquant');
      need(data.fields && typeof data.fields === 'object', 'fields manquant');
      need(isArr(data.hashtags), 'hashtags[] manquant');
      break;
    case AIGenerationType.VIDEO_SCRIPT:
      need(typeof data.durationSeconds === 'number', 'durationSeconds manquant');
      need(isStr(data.hook), 'hook manquant');
      need(isArr(data.scenes) && data.scenes.length > 0, 'scenes[] manquant');
      need(isStr(data.cta), 'cta manquant');
      break;
    case AIGenerationType.AUDIENCE_SUGGESTION:
      need(isArr(data.targetProfiles), 'targetProfiles[] manquant');
      break;
    default:
      errors.push('type inconnu');
  }
  return { valid: errors.length === 0, errors };
}
