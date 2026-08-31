import { TemporalSnapshotRow } from './ml-readiness.types';
import { buildSnapshot, RawSnapshotInputs } from './temporal-snapshot';

/**
 * Générateur de fixtures DÉTERMINISTE (aucun Math.random) : pseudo-aléa par hash d'index.
 * Sert UNIQUEMENT à prouver le PIPELINE. Ne prouve JAMAIS que les données de prod sont
 * ML_READY (§97/§118).
 */
const DAY = 86400000;
const HOUR = 3600000;
const frac = (i: number, salt: number) => ((Math.imul(i + 1, 2654435761) ^ Math.imul(salt + 7, 40503)) >>> 0) % 1000 / 1000;

export type FixtureMode = 'ml-wins' | 'ml-loses' | 'clean';

export function genSnapshots(n: number, mode: FixtureMode, labelName = 'LOT_GETS_BIDDER'): TemporalSnapshotRow[] {
  const base = 1_700_000_000_000;
  const rows: TemporalSnapshotRow[] = [];
  for (let i = 0; i < n; i++) {
    const decisionInstantMs = base + i * HOUR;
    const favorites = Math.round(frac(i, 1) * 20);
    const categoryPriorBidderRate = Number(frac(i, 2).toFixed(3));
    const views = Math.round(frac(i, 3) * 400);
    const registrations = Math.round(frac(i, 4) * 20);
    const bidders = Math.round(frac(i, 5) * 5);

    let bidderOutcome: number;
    if (mode === 'ml-wins') {
      // Signal porté par favorites + prior (que la baseline règles ignore ; views = bruit).
      const signal = 0.08 * favorites + 1.6 * categoryPriorBidderRate + (frac(i, 9) - 0.5) * 0.2;
      bidderOutcome = signal > 0.9 ? 2 : 0;
    } else if (mode === 'ml-loses') {
      // Signal = engagement (views) que la baseline capte déjà → ML ne gagne pas > seuil.
      bidderOutcome = views >= 150 ? 2 : 0;
    } else {
      bidderOutcome = frac(i, 8) > 0.5 ? 1 : 0;
    }

    const raw: RawSnapshotInputs = {
      entityId: `lot-${i}`, decisionInstantMs,
      auctionStartMs: decisionInstantMs + DAY, auctionEndMs: decisionInstantMs + 3 * DAY,
      category: ['BTP', 'AUTO', 'IMMO'][i % 3], sellerType: i % 2 ? 'pro' : 'particulier',
      marketingReadiness: 40 + Math.round(frac(i, 6) * 60),
      lotViewsAsOf: views, favoritesAsOf: favorites, registrationsAsOf: registrations,
      biddersAsOf: bidders, bidsAsOf: bidders * 2, campaignExists: frac(i, 7) > 0.7,
      trackingQuality: Number(frac(i, 10).toFixed(2)), categoryPriorBidderRate,
      outcomeDistinctBidders: bidderOutcome, outcomeSold: bidderOutcome >= 1,
    };
    rows.push(buildSnapshot(raw, labelName));
  }
  return rows;
}
