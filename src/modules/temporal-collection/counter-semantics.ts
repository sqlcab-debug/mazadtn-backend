import { CounterKind } from './temporal.types';

/**
 * Sémantique DOCUMENTÉE de chaque compteur (§13). On ne mélange jamais cumulatif et
 * fenêtré : les métriques fenêtrées (viewsLast24h…) sont DÉRIVÉES par différence de deux
 * snapshots cumulés (voir window-metrics), jamais lues telles quelles.
 */
export interface CounterSpec { field: string; kind: CounterKind; monotonic: boolean; note: string; }

export const COUNTER_SPECS: CounterSpec[] = [
  { field: 'lotViews', kind: 'cumulative', monotonic: true, note: 'lots.view_count — cumulatif, ne doit jamais décroître.' },
  { field: 'uniqueVisitors', kind: 'cumulative', monotonic: true, note: 'approx cumulée (agrégée, privacy-safe).' },
  { field: 'favorites', kind: 'point-in-time', monotonic: false, note: 'favoris ACTIFS (soft-delete) → peut baisser légitimement (unfavorite).' },
  { field: 'registrations', kind: 'cumulative', monotonic: true, note: 'inscriptions à la vente — cumulatif.' },
  { field: 'bidders', kind: 'cumulative', monotonic: true, note: 'enchérisseurs distincts — cumulatif.' },
  { field: 'bids', kind: 'cumulative', monotonic: true, note: 'enchères — cumulatif.' },
  { field: 'marketingReadiness', kind: 'point-in-time', monotonic: false, note: 'score déterministe à T.' },
  { field: 'trackingQuality', kind: 'point-in-time', monotonic: false, note: 'indice à T.' },
  { field: 'attributionQuality', kind: 'point-in-time', monotonic: false, note: 'indice agrégé à T.' },
];

const BY_FIELD = new Map(COUNTER_SPECS.map((s) => [s.field, s]));
export function counterSpec(field: string): CounterSpec | undefined { return BY_FIELD.get(field); }

/** Champs cumulés monotones (une baisse = anomalie qualité, §17). */
export const MONOTONIC_CUMULATIVE = COUNTER_SPECS.filter((s) => s.kind === 'cumulative' && s.monotonic).map((s) => s.field);
