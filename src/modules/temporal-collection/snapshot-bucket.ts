import { DEFAULT_CAPTURE_INTERVAL_MS } from './temporal.constants';

/**
 * Bucketing temporel pour l'IDEMPOTENCE (§11) : deux captures d'un même lot dans le même
 * bucket + même version = une seule ligne logique. Le bucket = floor(capturedAt / interval).
 */
export function bucketFor(capturedAtMs: number, intervalMs: number = DEFAULT_CAPTURE_INTERVAL_MS): number {
  return Math.floor(capturedAtMs / Math.max(1, intervalMs));
}

/** Clé d'idempotence logique (persistée en index UNIQUE). */
export function idempotencyKey(lotId: string, bucket: number, snapshotVersion: number): string {
  return `${lotId}:${bucket}:v${snapshotVersion}`;
}
