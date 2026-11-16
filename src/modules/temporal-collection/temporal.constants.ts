/**
 * Phase 5 — Temporal Data Instrumentation. Constantes CENTRALISÉES (§8 : ne pas
 * hardcoder ailleurs). Rien n'est actif tant que les flags `growth.temporalCollection.*`
 * sont OFF (défaut). Aucune PII, aucune action métier, aucune dépense.
 */

/** Version du SCHÉMA de snapshot (incrémentée si la structure change). */
export const SNAPSHOT_VERSION = 1;
/** Version de la SOURCE des données (sémantique des compteurs). */
export const SOURCE_VERSION = 'lots.counters.v1';

/** Intervalle de capture périodique par défaut (configurable via app_settings). */
export const DEFAULT_CAPTURE_INTERVAL_MS = 30 * 60 * 1000; // 30 min
/** Fenêtre d'agrégation/debounce pour les captures event-driven (§10). */
export const DEFAULT_DEBOUNCE_WINDOW_MS = 5 * 60 * 1000;   // 5 min
/** Un snapshot est « STALE » au-delà de ce délai depuis capturedAt. */
export const STALE_AFTER_MS = 90 * 60 * 1000;              // 90 min

const HOUR = 3600000;
const DAY = 86400000;

/** Checkpoints marketing (heures avant la fin de vente) + tolérance de rattachement. */
export interface CheckpointDef { label: string; hoursToEnd: number; toleranceMs: number; }
export const CHECKPOINTS: CheckpointDef[] = [
  { label: 'J-7', hoursToEnd: 7 * 24, toleranceMs: 12 * HOUR },
  { label: 'J-3', hoursToEnd: 3 * 24, toleranceMs: 12 * HOUR },
  { label: 'J-1', hoursToEnd: 24, toleranceMs: 6 * HOUR },
  { label: 'H-3', hoursToEnd: 3, toleranceMs: 1 * HOUR },
  { label: 'H-1', hoursToEnd: 1, toleranceMs: 30 * 60000 },
  { label: 'H-0.5', hoursToEnd: 0.5, toleranceMs: 15 * 60000 },
];
/** Checkpoints « obligatoires » pour la couverture ML (§39). */
export const CORE_CHECKPOINTS = ['J-7', 'J-3', 'J-1', 'H-3'];

export { HOUR, DAY };
