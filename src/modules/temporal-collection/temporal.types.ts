/** Phase 5 — Types du domaine temporel. Features à T d'un côté, outcomes futurs de l'autre. */

export type CaptureTrigger = 'PERIODIC' | 'EVENT' | 'MANUAL' | 'BACKFILL';
export type DataQuality = 'COMPLETE' | 'PARTIAL' | 'STALE' | 'INCONSISTENT';

/** Sémantique d'un compteur (§13) — ne jamais mélanger. */
export type CounterKind = 'cumulative' | 'windowed' | 'point-in-time' | 'derived';

/**
 * Snapshot temporel = CE QUI ÉTAIT CONNU À L'INSTANT capturedAt. IMMUABLE (§5).
 * Aucune PII (§21). Aucun label futur (§22/§24).
 */
export interface TemporalSnapshot {
  id?: string;
  lotId: string;
  saleId: string | null;
  capturedAt: number;          // instant métier réel de la mesure (ms)
  auctionStartAt: number | null;
  auctionEndAt: number | null;
  auctionPhase: string;        // DISCOVERY/ACCELERATION/URGENCY/FINAL_PUSH/ENDED/UNKNOWN
  hoursToAuctionEnd: number | null;
  checkpointLabel: string | null; // J-7/J-3/J-1/H-3… si rattachable, sinon null

  // Compteurs cumulés / point-in-time connus à T
  lotViews: number | null;
  uniqueVisitors: number | null;
  favorites: number | null;
  registrations: number | null;
  bidders: number | null;
  bids: number | null;

  // Signaux dérivés déterministes (à T)
  marketingReadiness: number | null;
  trackingQuality: number | null;    // 0..1
  attributionQuality: number | null; // 0..1 (agrégé, privacy-safe)

  campaignExists: boolean;
  campaignStatus: string | null;

  quality: DataQuality;
  qualityReasons: string[];
  captureTrigger: CaptureTrigger;
  bucket: number;              // clé d'idempotence temporelle
  snapshotVersion: number;
  sourceVersion: string;
  createdAt?: number;          // horodatage DB (≠ capturedAt) (§12)
}

/**
 * Outcome = LABEL FUTUR, enregistré UNIQUEMENT après clôture réelle (§23). Table SÉPARÉE.
 * Jamais fusionné dans un snapshot pré-enchère (§24/§25).
 */
export interface LotOutcome {
  lotId: string;
  saleId: string | null;
  auctionEndedAt: number;
  hadBidder: boolean;
  bidderCount: number;
  bidCount: number;
  sold: boolean;
  winningBidAmount: number | null;   // null si indisponible
  paymentCompleted: boolean | null;  // null si financier incomplet
  commissionAmount: number | null;
  outcomeRecordedAt: number;
}

export interface DeltaResult {
  fromAt: number; toAt: number; hours: number;
  deltas: Record<string, number | null>;
  regressions: string[]; // compteurs cumulés en baisse (anomalie qualité, §17)
}

export interface WindowMetric { field: string; windowMs: number; value: number | null; reason?: string; }
export interface VelocityResult { field: string; perHour: number | null; }

export type CollectionStatus = 'NOT_STARTED' | 'COLLECTING' | 'PARTIAL' | 'SUFFICIENT_FOR_EVALUATION';

export interface CheckpointCoverage { label: string; eligible: number; covered: number; pct: number; }
export interface TemporalCoverage {
  snapshotCount: number;
  lotsCovered: number;
  firstSnapshotAt: number | null;
  latestSnapshotAt: number | null;
  historyDays: number;
  temporalCoveragePercent: number;
  checkpoints: CheckpointCoverage[];
  status: CollectionStatus;
  qualityIssues: number;
}

export type Reconstructibility = 'RECONSTRUCTIBLE' | 'PARTIALLY_RECONSTRUCTIBLE' | 'NOT_RECONSTRUCTIBLE';
export interface BackfillAssessment { field: string; reconstructibility: Reconstructibility; reason: string; }
