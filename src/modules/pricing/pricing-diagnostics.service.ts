import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  resolveSellerCommission,
  ResolutionType,
  ResolutionSource,
} from './commission-resolver';
import { PricingContextLoader } from './pricing-context-loader.service';
import { CommissionConfigService } from './commission-config.service';
import { CommissionRuleCache, CacheStatistics } from './commission-rule-cache.service';

/**
 * Une catégorie RÉELLE avec le taux que le moteur lui applique effectivement.
 * Alimente la vue admin « Catégories » : l'admin ne voyait que les ~7 règles et
 * ignorait le taux des ~90 autres catégories (héritées ou GLOBAL).
 */
export interface CategoryResolutionRow {
  id: string;
  name: string | null;
  parentId: string | null;
  parentName: string | null;
  /** Profondeur dans l'arbre (0 = racine) — pour l'indentation/regroupement. */
  depth: number;
  /** Taux vendeur EFFECTIF en POURCENT (l'acheteur est toujours à 0). */
  sellerRatePercent: number;
  /** EXACT (règle sur la catégorie) / PARENT (héritée) / GLOBAL (défaut) / NONE. */
  resolutionType: ResolutionType;
  source: ResolutionSource;
  ruleId: number | null;
  ruleLabel: string | null;
  /** Catégorie ancêtre qui a fourni la règle (cas PARENT). */
  sourceCategoryId: string | null;
  sourceCategoryName: string | null;
}

export interface CategoriesResolutionReport {
  generatedAt: string;
  totalCategories: number;
  /** Taux de la règle globale active, en pourcent. */
  defaultSellerRatePercent: number | null;
  counts: { exact: number; parent: number; global: number; none: number };
  categories: CategoryResolutionRow[];
}

export interface EngineDiagnostics {
  engineVersion: 'V2';
  engineEnabled: boolean;
  shadowMode: boolean;
  cacheEnabled: boolean;
  cacheHitRate: number;
  categories: number;
  rules: number;
  // Partition EXACTE des catégories par provenance de résolution :
  directResolution: number;
  parentResolution: number;
  globalResolution: number;
  mappingFallback: number;
  unresolved: number;
  // Supervision architecture / legacy :
  directRules: number;
  mappingRules: number;
  defaultConflict: boolean;
  loopsDetected: number;
  orphanCategories: number;
  deactivatedRules: number;
  defaultRuleId: number | null;
  defaultSellerRate: number | null; // en %
  defaultBuyerRate: number; // toujours 0
  avgResolveMicros: number | null;
}

export interface LegacyMigrationReport {
  categories: number;
  uuidRules: number; // règles rattachées à category_uuid
  mappingRules: number; // entrées commission_category_mapping (legacy)
  directResolutionPct: number;
  fallbackMappingPct: number;
  mappingFallbackCount: number;
  warning: string | null;
  go: boolean;
  verdict: string;
}

/**
 * PHASE 2 (V2.1) — DIAGNOSTICS du moteur de commission (LECTURE SEULE).
 *
 * Fournit un audit FRAIS (recalculé depuis le loader, indépendant de la chaleur du cache),
 * les statistiques du cache, et le rapport de retrait du legacy `commission_category_mapping`
 * avec verdict GO/NO-GO automatique (GO ⇔ fallback mapping = 0 %).
 *
 * Ne mute jamais la base : agrège et mesure uniquement.
 */
@Injectable()
export class PricingDiagnosticsService {
  private readonly logger = new Logger(PricingDiagnosticsService.name);

  constructor(
    private readonly loader: PricingContextLoader,
    private readonly config: CommissionConfigService,
    private readonly cache: CommissionRuleCache,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * LECTURE SEULE — taux EFFECTIF de CHAQUE catégorie réelle.
   *
   * Réutilise volontairement `resolveSellerCommission` (le résolveur du moteur) au
   * lieu de recalculer en SQL : la vue admin ne peut donc pas diverger de ce qui est
   * réellement appliqué au règlement. Aucune écriture, aucun taux modifié.
   */
  async getCategoriesResolution(): Promise<CategoriesResolutionReport> {
    const ctx = await this.loader.load();
    const cats = await this.loader.loadCategories();
    const nameById = new Map(cats.map((c) => [c.id, c.label ?? null]));

    // Profondeur = nb de sauts jusqu'à la racine (borné, hiérarchie potentiellement cassée).
    const depthOf = (id: string): number => {
      let depth = 0;
      let cur: string | null = id;
      for (let hops = 0; hops < 24; hops++) {
        const parent = ctx.parentOf.get(cur as string) ?? null;
        if (!parent) break;
        cur = parent;
        depth++;
      }
      return depth;
    };

    const counts = { exact: 0, parent: 0, global: 0, none: 0 };
    const rows: CategoryResolutionRow[] = cats.map((c) => {
      const r = resolveSellerCommission(c.id, ctx);
      if (r.resolutionType === 'EXACT') counts.exact++;
      else if (r.resolutionType === 'PARENT') counts.parent++;
      else if (r.resolutionType === 'GLOBAL') counts.global++;
      else counts.none++;

      const parentId = ctx.parentOf.get(c.id) ?? null;
      return {
        id: c.id,
        name: c.label ?? null,
        parentId,
        parentName: parentId ? (nameById.get(parentId) ?? null) : null,
        depth: depthOf(c.id),
        sellerRatePercent: r.sellerRatePercent,
        resolutionType: r.resolutionType,
        source: r.source,
        ruleId: r.ruleId,
        ruleLabel: r.label,
        sourceCategoryId: r.sourceCategoryId,
        sourceCategoryName: r.sourceCategoryId
          ? (nameById.get(r.sourceCategoryId) ?? null)
          : null,
      };
    });

    rows.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'fr'));

    const g = ctx.globalRule;
    return {
      generatedAt: new Date().toISOString(),
      totalCategories: rows.length,
      defaultSellerRatePercent:
        g ? Math.round(Number(g.sellerRate) * 10000) / 100 : null,
      counts,
      categories: rows,
    };
  }

  /**
   * LECTURE SEULE — taux de commission vendeur EFFECTIF d'UNE catégorie (résolveur
   * EXACT→PARENT→GLOBAL, IDENTIQUE au règlement). Sert à AFFICHER le taux dans le
   * formulaire de création de lot. L'acheteur ne paie AUCUNE commission (0, figé).
   * `categoryId` null/absent → taux GLOBAL par défaut. Aucune écriture.
   */
  async resolveCategoryRate(categoryId: string | null): Promise<{
    categoryId: string | null;
    sellerRatePercent: number;
    buyerRatePercent: number;
    resolutionType: string;
    source: string;
  }> {
    const ctx = await this.loader.load();
    const r = resolveSellerCommission(categoryId ?? null, ctx);
    return {
      categoryId: categoryId ?? null,
      sellerRatePercent: r.sellerRatePercent,
      buyerRatePercent: 0,
      resolutionType: r.resolutionType,
      source: r.source,
    };
  }

  /** Audit FRAIS du moteur (partition exacte des catégories + santé). */
  async getDiagnostics(): Promise<EngineDiagnostics> {
    const ctx = await this.loader.load();
    const cats = await this.loader.loadCategories();

    let direct = 0, parent = 0, global = 0, mappingFallback = 0, unresolved = 0;
    let orphanCategories = 0, loopsDetected = 0;
    const seenGlobalTargets = new Set<string>();
    for (const c of cats) {
      const r = resolveSellerCommission(c.id, ctx);
      if (r.source === 'mapping') mappingFallback++;
      else if (r.source === 'global') global++;
      else if (r.source === 'none') unresolved++;
      else if (r.source === 'direct') r.resolutionType === 'PARENT' ? parent++ : direct++;

      // Santé : détection d'orphelin (parent référencé mais absent) et de boucle.
      const loop = this.detectLoopOrOrphan(c.id, ctx.parentOf);
      if (loop === 'loop') loopsDetected++;
      else if (loop === 'orphan') orphanCategories++;
      if (r.source === 'global') seenGlobalTargets.add(c.id);
    }

    // Règles désactivées (SQL brut, lecture seule).
    let deactivatedRules = 0;
    try {
      const rows = await this.dataSource.query(
        `SELECT COUNT(*)::int AS n FROM mazadtn.pricing_rules WHERE is_active = false`,
      );
      deactivatedRules = rows?.[0]?.n ?? 0;
    } catch {
      /* non critique */
    }

    const g = ctx.globalRule;
    const stats = this.cache.statistics();
    return {
      engineVersion: 'V2',
      engineEnabled: this.config.isV2Enabled(),
      shadowMode: this.config.isShadowMode(),
      cacheEnabled: this.config.isRuleCacheEnabled(),
      cacheHitRate: stats.hitRate,
      categories: cats.length,
      rules: ctx.rulesById.size,
      directResolution: direct,
      parentResolution: parent,
      globalResolution: global,
      mappingFallback,
      unresolved,
      directRules: ctx.directRulesCount,
      mappingRules: ctx.mappingRulesCount,
      defaultConflict: ctx.defaultConflict,
      loopsDetected,
      orphanCategories,
      deactivatedRules,
      defaultRuleId: g?.id ?? null,
      defaultSellerRate: g ? Math.round(Number(g.sellerRate) * 10000) / 100 : null,
      defaultBuyerRate: 0,
      avgResolveMicros: stats.avgResolveMicros,
    };
  }

  /** Statistiques du cache. */
  getCacheInfo(): CacheStatistics {
    return this.cache.statistics();
  }

  /** PHASE 5 — Rapport de retrait du legacy mapping + verdict GO/NO-GO automatique. */
  async getLegacyMigrationReport(): Promise<LegacyMigrationReport> {
    const d = await this.getDiagnostics();
    const total = d.categories || 0;
    const fallbackMappingPct = total === 0 ? 0 : Math.round((d.mappingFallback / total) * 10000) / 100;
    const directResolutionPct =
      total === 0 ? 0 : Math.round(((d.directResolution + d.parentResolution + d.globalResolution) / total) * 10000) / 100;
    const go = d.mappingFallback === 0;
    return {
      categories: total,
      uuidRules: d.directRules,
      mappingRules: d.mappingRules,
      directResolutionPct,
      fallbackMappingPct,
      mappingFallbackCount: d.mappingFallback,
      warning: d.mappingFallback > 0 ? 'Legacy Mapping utilisé' : null,
      go,
      verdict: go ? 'GO suppression mapping' : 'NO GO',
    };
  }

  // Actions cache (délégation).
  async rebuildCache(): Promise<CacheStatistics> {
    await this.cache.rebuild();
    return this.cache.statistics();
  }
  clearCache(): CacheStatistics {
    this.cache.invalidateAll();
    return this.cache.statistics();
  }
  async warmupCache(): Promise<CacheStatistics> {
    await this.cache.warmup();
    return this.cache.statistics();
  }

  // ─────────────────────── interne ───────────────────────

  /** Détecte, pour une catégorie, une boucle parent ou un parent orphelin (référencé mais absent). */
  private detectLoopOrOrphan(
    start: string,
    parentOf: Map<string, string | null>,
  ): 'ok' | 'loop' | 'orphan' {
    let cur: string | null = start;
    const seen = new Set<string>();
    let hops = 0;
    while (cur && hops < 64) {
      if (seen.has(cur)) return 'loop';
      seen.add(cur);
      const parent = parentOf.get(cur);
      if (parent === undefined) return 'ok'; // pas de clé = feuille non listée (tolérée)
      if (parent === null) return 'ok'; // racine
      if (!parentOf.has(parent)) return 'orphan'; // parent référencé mais inexistant
      cur = parent;
      hops++;
    }
    return hops >= 64 ? 'loop' : 'ok';
  }
}
