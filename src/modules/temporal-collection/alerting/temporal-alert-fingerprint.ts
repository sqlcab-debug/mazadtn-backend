import { createHash } from 'crypto';
import { TemporalAlertType } from './temporal-alert.constants';

/**
 * Fingerprint d'alerte STABLE (§16) : dépend UNIQUEMENT de (type, environment, component,
 * scope). N'inclut JAMAIS de champ volatil (timestamp, durée, timeToAuction, metric, UUID
 * aléatoire) ni de PII → une même anomalie répétée mappe sur UNE seule alerte active.
 */
export function temporalAlertFingerprint(
  type: TemporalAlertType,
  environment: string,
  component: string,
  scope: string,
): string {
  const canonical = JSON.stringify({
    type,
    env: String(environment || '').toLowerCase(),
    component: String(component || 'temporal-collector').toLowerCase(),
    scope: String(scope || 'collector').toLowerCase(),
  });
  return createHash('sha256').update(canonical).digest('hex').slice(0, 40);
}
