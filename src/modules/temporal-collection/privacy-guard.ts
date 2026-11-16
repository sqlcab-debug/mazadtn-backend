import { TemporalSnapshot } from './temporal.types';

/**
 * Garde-fou PRIVACY (§21) : un snapshot ne contient QUE des champs agrégés/métier non
 * personnels. Toute clé hors whitelist ou tout motif PII → rejet.
 */
export const SNAPSHOT_ALLOWED_FIELDS = new Set<string>([
  'id', 'lotId', 'saleId', 'capturedAt', 'auctionStartAt', 'auctionEndAt', 'auctionPhase',
  'hoursToAuctionEnd', 'checkpointLabel', 'lotViews', 'uniqueVisitors', 'favorites',
  'registrations', 'bidders', 'bids', 'marketingReadiness', 'trackingQuality',
  'attributionQuality', 'campaignExists', 'campaignStatus', 'quality', 'qualityReasons',
  'captureTrigger', 'bucket', 'snapshotVersion', 'sourceVersion', 'createdAt',
]);

// Cible les IDENTIFIANTS personnels — pas les agrégats légitimes (ex. uniqueVisitors est OK).
const PII_PATTERN = /email|phone|firstname|lastname|fullname|\bname\b|address|adresse|\bip\b|ipaddr|visitor_?id|visitorid|session_?id|sessionid|\brib\b|password|token|\bmfa\b|iban|passport|\bcin\b/i;

export interface PrivacyCheck { ok: boolean; violations: string[]; }

export function checkSnapshotPrivacy(snap: Record<string, unknown>): PrivacyCheck {
  const violations: string[] = [];
  for (const key of Object.keys(snap)) {
    if (!SNAPSHOT_ALLOWED_FIELDS.has(key)) violations.push(`FIELD_NOT_ALLOWED:${key}`);
    if (PII_PATTERN.test(key)) violations.push(`PII_PATTERN:${key}`);
  }
  return { ok: violations.length === 0, violations };
}

/** Ne garde que les champs autorisés (défense en profondeur avant persistance). */
export function stripToAllowed(snap: TemporalSnapshot): TemporalSnapshot {
  const out: any = {};
  for (const k of Object.keys(snap)) if (SNAPSHOT_ALLOWED_FIELDS.has(k)) out[k] = (snap as any)[k];
  return out as TemporalSnapshot;
}
