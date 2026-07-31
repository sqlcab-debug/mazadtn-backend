import * as crypto from 'crypto';
import { GrowthEventType } from '../growth.constants';

/**
 * Métadonnées d'un événement métier (traçabilité + corrélation distribuée).
 * Aucune PII brute ici — uniquement des identifiants et de la corrélation.
 */
export interface EventMetadata {
  eventId: string; // uuid unique — clé d'idempotence
  eventType: string;
  eventVersion: number;
  occurredAt: string; // ISO-8601 UTC
  source: string; // module émetteur
  correlationId: string; // trace de bout en bout d'un flux métier
  causationId: string | null; // événement qui a causé celui-ci
  traceId: string;
  requestId: string | null;
  userId: string | null;
  tenantId: string | null;
}

/**
 * BaseEvent — tout événement Growth en hérite.
 * `payload` = données minimales non sensibles (IDs + valeurs). Le consommateur
 * fait le lookup des données complètes (jamais d'email/téléphone en clair ici).
 */
export abstract class BaseEvent<TPayload = Record<string, unknown>> {
  readonly metadata: EventMetadata;
  readonly payload: TPayload;

  constructor(params: {
    eventType: GrowthEventType | string;
    payload: TPayload;
    eventVersion?: number;
    source?: string;
    correlationId?: string;
    causationId?: string | null;
    traceId?: string;
    requestId?: string | null;
    userId?: string | null;
    tenantId?: string | null;
    occurredAt?: string;
    eventId?: string;
  }) {
    const id = params.eventId ?? crypto.randomUUID();
    this.payload = params.payload;
    this.metadata = {
      eventId: id,
      eventType: String(params.eventType),
      eventVersion: params.eventVersion ?? 1,
      occurredAt: params.occurredAt ?? new Date().toISOString(),
      source: params.source ?? 'growth-foundations',
      correlationId: params.correlationId ?? id,
      causationId: params.causationId ?? null,
      traceId: params.traceId ?? id,
      requestId: params.requestId ?? null,
      userId: params.userId ?? null,
      tenantId: params.tenantId ?? null,
    };
  }

  /** Représentation sérialisable stable (pour outbox + checksum). */
  toJSON(): { metadata: EventMetadata; payload: TPayload } {
    return { metadata: this.metadata, payload: this.payload };
  }

  /** Checksum SHA-256 déterministe du contenu (intégrité + dédup). */
  checksum(): string {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(this.toJSON()))
      .digest('hex');
  }
}

/**
 * GenericEvent — implémentation concrète générique (le métier créera des
 * sous-classes typées en G1). Utilisée par le relais et le self-test.
 */
export class GenericEvent<T = Record<string, unknown>> extends BaseEvent<T> {}
