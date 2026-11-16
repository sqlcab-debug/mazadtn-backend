/**
 * Statut applicatif MazadTN d'un job vidéo (indépendant du vocabulaire provider).
 */
export enum CreatifyJobStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

/**
 * Statuts bruts renvoyés par l'API Creatify (link_to_videos).
 * Source : docs.creatify.ai — "Possible values are pending, in_queue, running, failed, done".
 * `error` est ajouté par prudence (certaines réponses d'erreur), mappé vers FAILED.
 */
export type CreatifyProviderStatus =
  | 'pending'
  | 'in_queue'
  | 'running'
  | 'done'
  | 'failed'
  | 'error'
  | string;

/**
 * Mappe un statut provider Creatify vers le statut applicatif MazadTN.
 * Toute valeur inconnue est traitée prudemment comme PROCESSING (jamais COMPLETED).
 */
export function mapProviderStatus(providerStatus?: string | null): CreatifyJobStatus {
  const s = String(providerStatus || '').toLowerCase().trim();
  switch (s) {
    case 'done':
      return CreatifyJobStatus.COMPLETED;
    case 'failed':
    case 'error':
      return CreatifyJobStatus.FAILED;
    case 'pending':
      return CreatifyJobStatus.PENDING;
    case 'in_queue':
    case 'running':
      return CreatifyJobStatus.PROCESSING;
    default:
      // Statut inconnu : ne jamais conclure COMPLETED prématurément.
      return CreatifyJobStatus.PROCESSING;
  }
}

/** Un statut est-il terminal (plus de polling nécessaire) ? */
export function isTerminal(status: CreatifyJobStatus): boolean {
  return status === CreatifyJobStatus.COMPLETED || status === CreatifyJobStatus.FAILED;
}
