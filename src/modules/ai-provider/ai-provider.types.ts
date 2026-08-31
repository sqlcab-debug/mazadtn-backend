/**
 * Phase 1 — Contrats de la couche IA (provider-agnostic).
 * Aucun couplage à un SDK. Aucune PII ne transite par ces structures (voir sanitizer).
 */

export enum AIGenerationType {
  LOT_ANALYSIS = 'LOT_ANALYSIS',
  MARKETING_CONTENT = 'MARKETING_CONTENT',
  SEO_CONTENT = 'SEO_CONTENT',
  VIDEO_SCRIPT = 'VIDEO_SCRIPT',
  AUDIENCE_SUGGESTION = 'AUDIENCE_SUGGESTION',
}

export type AILanguage = 'fr' | 'ar' | 'en';
export type MarketingChannel =
  | 'facebook'
  | 'instagram'
  | 'tiktok'
  | 'linkedin'
  | 'seo'
  | 'email';

/**
 * Contexte marketing d'un lot APRÈS assainissement : uniquement des faits produit,
 * agrégats non nominatifs. AUCUNE PII (pas d'email/téléphone/adresse/ids utilisateur).
 */
export interface SafeLotMarketingContext {
  hasTitle: boolean;
  title: string;
  description: string;
  category: string | null;
  subcategory: string | null;
  brand: string | null;
  model: string | null;
  year: number | null;
  condition: string | null;
  locationGeneral: string | null; // gouvernorat/ville, non nominatif
  startingPrice: number | null;
  reservePrice: number | null;
  currency: string;
  auctionStart: string | null;
  auctionEnd: string | null;
  imageCount: number;
  sellerType: string | null; // 'pro' | 'particulier' | null — jamais un nom
  viewCount: number;
  favoriteCount: number;
  bidCount: number;
  uniqueBidders: number;
}

export interface AIUsage {
  inputTokens: number;
  outputTokens: number;
  costEstimate: number; // en USD (0 pour le mock)
}

export interface AIResult<T> {
  data: T;
  usage: AIUsage;
  provider: string;
  model: string;
  promptName: string;
  promptVersion: number;
  latencyMs: number;
  status: 'OK' | 'FAILED' | 'INVALID';
}

export interface AIRequest {
  generationType: AIGenerationType;
  promptName: string;
  promptVersion: number;
  language: AILanguage;
  channel?: MarketingChannel;
  variant?: 'A' | 'B' | 'C';
  /** Contexte SÛR (déjà assaini). */
  context: SafeLotMarketingContext;
  /** Angle/tonalité optionnel (validé/allowlisté par l'appelant). */
  angle?: string;
}

/** Interface provider — un domaine métier ne connaît QUE ceci. */
export interface AIProvider {
  readonly name: string;
  readonly model: string;
  /** Génère une sortie STRUCTURÉE validée par schéma. Ne lève pas sur input vide. */
  generateStructured<T = any>(req: AIRequest): Promise<AIResult<T>>;
  healthCheck(): Promise<{ ok: boolean; provider: string }>;
}

export const AI_PROVIDER = 'AI_PROVIDER';

// ── Formes de sortie structurées (validées à l'exécution) ──
export interface LotAnalysisOutput {
  summary: string;
  sellingPoints: string[];
  potentialConcerns: string[];
  targetProfiles: string[];
  marketingAngles: string[];
  missingInformation: string[];
  recommendedChannels: MarketingChannel[];
  contentRisks: string[];
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
}

export interface ChannelContentOutput {
  channel: MarketingChannel;
  language: AILanguage;
  variant: 'A' | 'B' | 'C';
  fields: Record<string, unknown>; // structure spécifique au canal (headline, caption…)
  hashtags: string[];
}

export interface VideoScriptOutput {
  durationSeconds: number;
  hook: string;
  scenes: { index: number; onScreenText: string; voiceover: string }[];
  cta: string;
  closing: string;
}
