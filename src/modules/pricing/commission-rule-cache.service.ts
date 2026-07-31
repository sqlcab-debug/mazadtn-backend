import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  resolveSellerCommission,
  SellerCommissionResolution,
  ResolutionType,
  ResolutionSource,
} from './commission-resolver';
import { PricingContextLoader, LoadedResolveContext } from './pricing-context-loader.service';
import { CommissionConfigService } from './commission-config.service';

/** Entrée de cache — règle de commission RÉSOLUE pour une catégorie (immuable). */
export interface ResolvedCommissionRule {
  categoryUuid: string;
  ruleId: number | null;
  inheritedFrom: string | null; // categorie source (EXACT/PARENT) ; null si GLOBAL/NONE
  resolutionType: ResolutionType;
  source: ResolutionSource;
  sellerRate: number;
  sellerRatePercent: number;
  buyerRate: 0;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  cacheCreatedAt: number; // epoch ms
  // conservés pour le read-through du moteur (résultat strictement identique) :
  resolution: SellerCommissionResolution;
  defaultConflict: boolean;
}

/** Répartition des résolutions par provenance (partition exacte des catégories). */
export interface ResolutionCounts {
  total: number;
  direct: number; // source=direct & EXACT (règle propre category_uuid)
  parent: number; // source=direct & PARENT (héritée)
  global: number; // source=global
  mappingFallback: number; // source=mapping (legacy)
  unresolved: number; // source=none
  mappingFallbackRate: number; // % — objectif 0
}

export interface CacheStatistics {
  enabled: boolean;
  size: number;
  hits: number;
  misses: number;
  invalidations: number;
  hitRate: number; // %
  uptimeMs: number;
  createdAt: number;
  lastWarmupAt: number | null;
  lastRebuildAt: number | null;
  lastInvalidationAt: number | null;
  warmupMs: number | null;
  rebuildMs: number | null;
  avgResolveMicros: number | null; // temps moyen de résolution (miss) en microsecondes
  counts: ResolutionCounts;
}

/**
 * PHASE 1 (V2.1) — CACHE MÉMOIRE du moteur de commission (LECTURE SEULE, thread-safe).
 *
 * - Structure : Map<category_uuid, ResolvedCommissionRule>.
 * - Aucune requête SQL après le warmup (le contexte de résolution est préchargé et conservé).
 * - Résultats STRICTEMENT identiques à la résolution directe (accélération pure, zéro logique métier).
 * - Thread-safe (event-loop Node) : reconstruction dans une Map NEUVE puis échange atomique ;
 *   un verrou de promesse déduplique les warmups concurrents.
 * - Invalidation : par catégorie, globale, ou reconstruction complète (à câbler sur tout
 *   changement de catégorie/hiérarchie/règle/migration).
 *
 * Ce composant NE MUTE JAMAIS la base : il ne fait que lire et mémoriser.
 */
@Injectable()
export class CommissionRuleCache implements OnModuleInit {
  private readonly logger = new Logger(CommissionRuleCache.name);

  private cache = new Map<string, ResolvedCommissionRule>();
  private ctx: LoadedResolveContext | null = null;
  private warming: Promise<void> | null = null;

  // Statistiques
  private readonly createdAt = Date.now();
  private hits = 0;
  private misses = 0;
  private invalidations = 0;
  private lastWarmupAt: number | null = null;
  private lastRebuildAt: number | null = null;
  private lastInvalidationAt: number | null = null;
  private warmupMs: number | null = null;
  private rebuildMs: number | null = null;
  private resolveSamples = 0;
  private resolveTotalMicros = 0;

  constructor(
    private readonly loader: PricingContextLoader,
    private readonly config: CommissionConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Réchauffement au boot OPT-IN (défaut OFF → démarrage prod inchangé). Best-effort.
    if (this.config.isRuleCacheEnabled() && this.config.isRuleCacheWarmupOnBoot()) {
      await this.warmup().catch((e) =>
        this.logger.warn(`[RuleCache] warmup boot ignoré: ${(e as Error).message}`),
      );
    }
  }

  // ───────────────────────── API ─────────────────────────

  /** Réchauffe le cache : charge le contexte + résout TOUTES les catégories. Échange atomique. */
  async warmup(): Promise<void> {
    if (this.warming) return this.warming; // déduplication des warmups concurrents
    this.warming = this.doWarmup();
    try {
      await this.warming;
    } finally {
      this.warming = null;
    }
  }

  private async doWarmup(): Promise<void> {
    const t0 = Date.now();
    const ctx = await this.loader.load();
    const cats = await this.loader.loadCategories();
    const next = new Map<string, ResolvedCommissionRule>();
    for (const c of cats) next.set(c.id, this.resolveEntry(c.id, ctx));
    // Échange atomique (event-loop) : aucun lecteur ne voit un état partiel.
    this.ctx = ctx;
    this.cache = next;
    this.lastWarmupAt = Date.now();
    this.warmupMs = this.lastWarmupAt - t0;
    this.logger.log(`[RuleCache] warmup → ${next.size} catégories en ${this.warmupMs} ms`);
  }

  /** Reconstruction complète = vidage + warmup. */
  async rebuild(): Promise<void> {
    const t0 = Date.now();
    this.invalidateAll();
    await this.warmup();
    this.lastRebuildAt = Date.now();
    this.rebuildMs = this.lastRebuildAt - t0;
    this.logger.log(`[RuleCache] rebuild en ${this.rebuildMs} ms`);
  }

  /** Récupère la règle résolue d'une catégorie (hit) ou la calcule à la volée (miss). */
  async get(categoryUuid: string): Promise<ResolvedCommissionRule | null> {
    const hit = this.cache.get(categoryUuid);
    if (hit) {
      this.hits++;
      return hit;
    }
    this.misses++;
    // Miss : garantir un contexte chargé (warmup paresseux si nécessaire), puis résoudre SANS SQL.
    if (!this.ctx) await this.warmup();
    if (!this.ctx) return null; // chargement impossible
    const entry = this.resolveEntry(categoryUuid, this.ctx);
    this.put(categoryUuid, entry);
    return entry;
  }

  /** Insère/écrase une entrée (usage interne + tests). */
  put(categoryUuid: string, entry: ResolvedCommissionRule): void {
    this.cache.set(categoryUuid, entry);
  }

  /** Invalide UNE catégorie. */
  invalidate(categoryUuid: string): void {
    if (this.cache.delete(categoryUuid)) {
      this.invalidations++;
      this.lastInvalidationAt = Date.now();
    }
  }

  /** Invalide TOUT (et marque le contexte périmé → rechargé au prochain warmup/get). */
  invalidateAll(): void {
    this.cache = new Map();
    this.ctx = null;
    this.invalidations++;
    this.lastInvalidationAt = Date.now();
    this.logger.log('[RuleCache] invalidateAll');
  }

  /** Statistiques complètes (observabilité). */
  statistics(): CacheStatistics {
    const totalReads = this.hits + this.misses;
    return {
      enabled: this.config.isRuleCacheEnabled(),
      size: this.cache.size,
      hits: this.hits,
      misses: this.misses,
      invalidations: this.invalidations,
      hitRate: totalReads === 0 ? 0 : Math.round((this.hits / totalReads) * 10000) / 100,
      uptimeMs: Date.now() - this.createdAt,
      createdAt: this.createdAt,
      lastWarmupAt: this.lastWarmupAt,
      lastRebuildAt: this.lastRebuildAt,
      lastInvalidationAt: this.lastInvalidationAt,
      warmupMs: this.warmupMs,
      rebuildMs: this.rebuildMs,
      avgResolveMicros: this.resolveSamples === 0 ? null : Math.round(this.resolveTotalMicros / this.resolveSamples),
      counts: this.resolutionCounts(),
    };
  }

  /** Répartition des résolutions par provenance à partir des entrées en cache (partition exacte). */
  resolutionCounts(): ResolutionCounts {
    let direct = 0, parent = 0, global = 0, mappingFallback = 0, unresolved = 0;
    for (const e of this.cache.values()) {
      if (e.source === 'mapping') mappingFallback++;
      else if (e.source === 'global') global++;
      else if (e.source === 'none') unresolved++;
      else if (e.source === 'direct') e.resolutionType === 'PARENT' ? parent++ : direct++;
    }
    const total = this.cache.size;
    return {
      total, direct, parent, global, mappingFallback, unresolved,
      mappingFallbackRate: total === 0 ? 0 : Math.round((mappingFallback / total) * 10000) / 100,
    };
  }

  /** Le contexte est-il chargé ? (pour diagnostics/tests). */
  isWarm(): boolean {
    return this.ctx != null;
  }

  // ─────────────────────── interne ───────────────────────

  private resolveEntry(categoryUuid: string, ctx: LoadedResolveContext): ResolvedCommissionRule {
    const t0 = process.hrtime.bigint();
    const r = resolveSellerCommission(categoryUuid, ctx);
    const micros = Number(process.hrtime.bigint() - t0) / 1000;
    this.resolveSamples++;
    this.resolveTotalMicros += micros;
    return {
      categoryUuid,
      ruleId: r.ruleId,
      inheritedFrom: r.sourceCategoryId,
      resolutionType: r.resolutionType,
      source: r.source,
      sellerRate: r.sellerRate,
      sellerRatePercent: r.sellerRatePercent,
      buyerRate: 0,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo,
      cacheCreatedAt: Date.now(),
      resolution: r,
      defaultConflict: ctx.defaultConflict,
    };
  }
}
