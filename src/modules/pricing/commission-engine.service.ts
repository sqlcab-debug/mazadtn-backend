import {
  Injectable,
  Logger,
  ForbiddenException,
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { PricingRule } from './entities/pricing-rule.entity';
import { CommissionSnapshot } from './entities/commission-snapshot.entity';
import { CommissionAuditTrail } from './entities/commission-audit-trail.entity';
import { CommissionOverrideAudit } from './entities/commission-override-audit.entity';
import { Lot } from '../lots/entities/lot.entity';
import { PricingRuleEngine } from './pricing-rule.engine';
import { CommissionConfigService } from './commission-config.service';
import { PricingContextLoader } from './pricing-context-loader.service';
import { CommissionRuleCache } from './commission-rule-cache.service';
import {
  resolveSellerCommission,
  type SellerCommissionResolution,
} from './commission-resolver';

/** PHASE 4 — aucune règle résoluble (ni catégorie, ni défaut) → erreur métier. */
export class CommissionRuleNotFoundException extends UnprocessableEntityException {
  constructor(detail: string) {
    super({ error: 'COMMISSION_RULE_NOT_FOUND', message: detail });
  }
}

export type RuleMatch =
  | 'category_uuid' // ARCHITECTURE CIBLE — règle directe pricing_rules.category_uuid (EXACT)
  | 'category_uuid_inherited' // règle directe héritée d'un parent
  | 'mapping' // fallback compat — commission_category_mapping (EXACT)
  | 'mapping_inherited' // fallback compat hérité
  | 'global'; // règle globale par défaut

export interface CommissionOverrideInput {
  buyerRate?: number; // fraction (ex. 0.10)
  sellerRate?: number;
  reason: string;
}

export interface SnapshotOptions {
  actorId?: string | null;
  actorRole?: string | null;
  override?: CommissionOverrideInput | null;
}

export interface ClosingCommission {
  source: 'v2-snapshot';
  buyerFeePercent: number;
  buyerFeeAmount: number;
  sellerFeePercent: number;
  sellerFeeAmount: number;
  platformRevenue: number;
  vatAmount: number;
  pricingRuleId: number | null;
  // PHASE 7 — traçage avant/après/différence (acheteur)
  legacyBuyerFeePercent: number;
  legacyBuyerFeeAmount: number;
  buyerFeeDiff: number;
}

/**
 * PHASE 6/10 — Résultat de la comparaison SHADOW (F0 actif vs V2 simulé).
 * Non décisionnaire : journalisé uniquement, aucun montant de production modifié.
 */
export interface ShadowComparison {
  lotId: string | null;
  saleId: string | null;
  categoryId: string | null;
  resolutionType: string;
  ruleId: number | null;
  adjudicationPrice: number;
  legacySellerRatePercent: number; // = platform_commission_percent (F0)
  v2SellerRatePercent: number;
  legacyCommissionAmount: number;
  v2CommissionAmount: number;
  legacySellerNetAmount: number;
  v2SellerNetAmount: number;
  buyerFeeLegacy: 0; // F0 : l'acheteur paie le prix adjugé → 0
  buyerFeeV2: 0; // V2 : acheteur = 0 par construction
  differenceAmount: number; // v2Commission - legacyCommission (attendu 0 à 5 %)
  shadowMode: true;
}

// PHASE 9 — NormalizationReport a migré dans PricingMigrationService (le moteur ne mute plus les règles).

/**
 * Sprint A — Moteur de commissions V2 (gaté COMMISSION_ENGINE_V2_ENABLED).
 *  - Publication : fige un snapshot immuable depuis pricing_rules (résolu par
 *    NOM de catégorie : FR → AR → EN → code ; PAS de fallback silencieux ;
 *    erreur métier si aucune règle ni défaut). Override possible ADMIN only.
 *  - Clôture : calcule commission acheteur + vendeur + revenu plateforme + TVA
 *    depuis LE SNAPSHOT (jamais la règle live → non-rétroactivité), avec
 *    traçage avant/après/diff.
 * No-op (null) si flag OFF. Pas d'exception propagée par les orchestrateurs
 * de masse (snapshotSaleLots capture par lot).
 */
@Injectable()
export class CommissionEngineService {
  private readonly logger = new Logger(CommissionEngineService.name);

  constructor(
    @InjectRepository(CommissionSnapshot)
    private readonly snapshotRepo: Repository<CommissionSnapshot>,
    @InjectRepository(CommissionAuditTrail)
    private readonly auditRepo: Repository<CommissionAuditTrail>,
    @InjectRepository(CommissionOverrideAudit)
    private readonly overrideRepo: Repository<CommissionOverrideAudit>,
    @InjectRepository(PricingRule)
    private readonly ruleRepo: Repository<PricingRule>,
    @InjectRepository(Lot)
    private readonly lotRepo: Repository<Lot>,
    private readonly dataSource: DataSource,
    private readonly config: CommissionConfigService,
    private readonly contextLoader: PricingContextLoader,
    private readonly ruleCache: CommissionRuleCache,
  ) {}

  private normalize(s?: string | null): string {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  private async categoryInfo(
    categoryId?: string | null,
  ): Promise<{ nameFr: string | null; nameAr: string | null; nameEn: string | null; code: string | null } | null> {
    if (!categoryId) return null;
    try {
      const rows = await this.dataSource.query(
        `SELECT name_fr, name_ar, name_en, code FROM mazadtn.categories WHERE id = $1 LIMIT 1`,
        [categoryId],
      );
      const r = rows?.[0];
      if (!r) return null;
      return { nameFr: r.name_fr ?? null, nameAr: r.name_ar ?? null, nameEn: r.name_en ?? null, code: r.code ?? null };
    } catch (e) {
      this.logger.warn(`[CommissionV2] categoryInfo lookup failed: ${(e as Error).message}`);
      return null;
    }
  }

  /**
   * Sprint A.2 — Résolution DÉTERMINISTE par mapping UUID (lookup direct +
   * remontée parent_id). AUCUN matching textuel, AUCUN fallback silencieux.
   * Lève CommissionRuleNotFoundException si aucun mapping (ni catégorie ni
   * ancêtre) ou si le mapping pointe une règle inactive/supprimée.
   */
  async resolveRuleForLot(lot: {
    categoryId?: string | null;
  }): Promise<{ rule: PricingRule; matchedBy: RuleMatch; categoryLabel: string | null }> {
    const info = await this.categoryInfo(lot?.categoryId);
    const label = info?.nameFr ?? info?.nameEn ?? info?.nameAr ?? info?.code ?? null;

    // ARCHITECTURE CIBLE — résolution UNIFIÉE via le résolveur canonique :
    // pricing_rules.category_uuid (direct) → commission_category_mapping (fallback) →
    // remontée parent_id → GLOBAL. Le moteur ne fait que LIRE.
    const ctx = await this.buildResolveCtx();
    if (ctx.defaultConflict) {
      throw new CommissionRuleNotFoundException(
        `Conflit : plusieurs règles globales par défaut actives — impossible de choisir.`,
      );
    }
    const res = resolveSellerCommission(lot?.categoryId ?? null, ctx);
    if (res.resolutionType === 'NONE' || res.ruleId == null) {
      throw new CommissionRuleNotFoundException(
        `Aucune règle résoluble (ni catégorie UUID, ni mapping, ni globale) pour la catégorie "${label ?? lot?.categoryId ?? 'inconnue'}".`,
      );
    }
    const rule = await this.ruleRepo.findOne({ where: { id: res.ruleId } });
    if (!rule) {
      throw new CommissionRuleNotFoundException(`Règle #${res.ruleId} introuvable (catégorie "${label ?? ''}").`);
    }
    const matchedBy: RuleMatch =
      res.source === 'global'
        ? 'global'
        : res.source === 'direct'
          ? res.resolutionType === 'EXACT'
            ? 'category_uuid'
            : 'category_uuid_inherited'
          : res.resolutionType === 'EXACT'
            ? 'mapping'
            : 'mapping_inherited';
    return { rule, matchedBy, categoryLabel: label };
  }

  private async writeAudit(entry: Partial<CommissionAuditTrail>): Promise<void> {
    try {
      await this.auditRepo.save(this.auditRepo.create({ engineVersion: 'v2', ...entry }));
    } catch (e) {
      this.logger.warn(`[CommissionV2] audit write failed: ${(e as Error).message}`);
    }
  }

  /**
   * PHASE 3 + 5 — Fige le snapshot d'un lot à la publication. Idempotent + immuable.
   * @param actorOrOpts string (actorId) ou SnapshotOptions (avec override ADMIN).
   * @throws CommissionRuleNotFoundException si aucune règle.
   * @throws ForbiddenException si override demandé par un non-ADMIN.
   * @throws BadRequestException si override sans justification ou hors bornes.
   */
  async snapshotLotForPublication(
    lot: Lot,
    actorOrOpts?: string | SnapshotOptions | null,
  ): Promise<CommissionSnapshot | null> {
    if (!this.config.isV2Enabled()) return null;
    if (!lot?.id) return null;

    const opts: SnapshotOptions =
      typeof actorOrOpts === 'string' || actorOrOpts == null
        ? { actorId: (actorOrOpts as string) ?? null }
        : actorOrOpts;

    const existing = await this.snapshotRepo.findOne({ where: { lotId: lot.id } });
    if (existing) return existing; // immuable — jamais réécrit

    const { rule, matchedBy, categoryLabel } = await this.resolveRuleForLot(lot);

    // PHASE 7 — modèle officiel MazadTN (intermédiaire) : l'acheteur ne paie AUCUNE
    // commission → buyerRate figé à 0, quelle que soit la règle. Seul le vendeur est commissionné.
    let buyerRate = 0;
    let sellerRate = Number(rule.sellerRate);
    let isOverride = false;

    // PHASE 5 — Override ADMIN only, justification + bornes obligatoires.
    if (opts.override && (opts.override.buyerRate != null || opts.override.sellerRate != null)) {
      if (!this.config.isManualRateAllowed(opts.actorRole)) {
        throw new ForbiddenException({
          error: 'COMMISSION_OVERRIDE_FORBIDDEN',
          message: "Seul un ADMIN peut surcharger les taux de commission.",
        });
      }
      const reason = String(opts.override.reason || '').trim();
      if (!reason) {
        throw new BadRequestException({
          error: 'COMMISSION_OVERRIDE_REASON_REQUIRED',
          message: 'Une justification est obligatoire pour un override de commission.',
        });
      }
      // Modèle officiel : aucune commission acheteur → un override buyerRate > 0 est REFUSÉ.
      if (opts.override.buyerRate != null && Number(opts.override.buyerRate) > 0) {
        throw new BadRequestException({
          error: 'BUYER_COMMISSION_FORBIDDEN',
          message: "L'acheteur ne paie aucune commission MazadTN — un taux acheteur > 0 est interdit.",
        });
      }
      const newBuyer = 0; // toujours 0
      const newSeller = opts.override.sellerRate != null ? Number(opts.override.sellerRate) : sellerRate;
      const check = PricingRuleEngine.validateRate(rule, newBuyer, newSeller);
      if (!check.valid) {
        throw new BadRequestException({ error: 'COMMISSION_OVERRIDE_OUT_OF_BOUNDS', message: check.reason });
      }
      // audit override AVANT d'écrire le snapshot
      await this.writeOverrideAudit({
        saleId: lot.saleId ?? null,
        lotId: lot.id,
        categoryId: lot.categoryId ?? null,
        pricingRuleId: rule.id ?? null,
        pricingRuleLabel: rule.label ?? null,
        originalBuyerRate: buyerRate,
        originalSellerRate: sellerRate,
        overrideBuyerRate: opts.override.buyerRate != null ? newBuyer : null,
        overrideSellerRate: opts.override.sellerRate != null ? newSeller : null,
        reason,
        performedBy: opts.actorId ?? null,
        performedByRole: opts.actorRole ?? null,
      });
      buyerRate = newBuyer;
      sellerRate = newSeller;
      isOverride = true;
    }

    const snapshot = this.snapshotRepo.create({
      saleId: lot.saleId ?? null,
      lotId: lot.id,
      categoryId: lot.categoryId ?? null,
      categoryLabel,
      pricingRuleId: rule.id ?? null,
      pricingRuleLabel: rule.label ?? null,
      buyerRate,
      sellerRate,
      buyerFeePercent: Math.round(buyerRate * 10000) / 100,
      sellerFeePercent: Math.round(sellerRate * 10000) / 100,
      buyerFeeAmount: null,
      sellerFeeAmount: null,
      platformRevenueAmount: null,
      minFeeBuyer: Number(rule.minFeeBuyer ?? 0),
      maxFeeBuyer: rule.maxFeeBuyer != null ? Number(rule.maxFeeBuyer) : null,
      minFeeSeller: Number(rule.minFeeSeller ?? 0),
      maxFeeSeller: rule.maxFeeSeller != null ? Number(rule.maxFeeSeller) : null,
      vatApplicable: !!lot.vatApplicable,
      isOverride,
      currency: 'TND',
      source: 'commission_engine_v2',
      lockedBy: opts.actorId ?? null,
    });

    let saved: CommissionSnapshot;
    try {
      saved = await this.snapshotRepo.save(snapshot);
    } catch (e) {
      const again = await this.snapshotRepo.findOne({ where: { lotId: lot.id } });
      if (again) return again;
      this.logger.warn(`[CommissionV2] snapshot save failed for lot ${lot.id}: ${(e as Error).message}`);
      return null;
    }

    await this.writeAudit({
      event: 'snapshot_created',
      saleId: lot.saleId ?? null,
      lotId: lot.id,
      categoryId: lot.categoryId ?? null,
      sourceRuleId: rule.id ?? null,
      sourceRuleLabel: rule.label ?? null,
      buyerRate,
      sellerRate,
      performedBy: opts.actorId ?? null,
      note: `matchedBy=${matchedBy} cat="${categoryLabel ?? ''}"${isOverride ? ' OVERRIDE' : ''}`,
    });
    this.logger.log(
      `[CommissionV2] snapshot lot ${lot.id} → rule "${rule.label}" (${matchedBy}) buyer=${buyerRate} seller=${sellerRate}${isOverride ? ' [override]' : ''}`,
    );
    return saved;
  }

  /** PHASE 3 — Fige tous les lots d'une vente (no-op si OFF). Capture par lot (ne casse pas la publication). */
  async snapshotSaleLots(
    saleId: string,
    actorId?: string | null,
  ): Promise<{ created: number; skipped: number; failed: number; disabled: boolean }> {
    if (!this.config.isV2Enabled()) return { created: 0, skipped: 0, failed: 0, disabled: true };
    const lots = await this.lotRepo.find({ where: { saleId } });
    let created = 0;
    let skipped = 0;
    let failed = 0;
    for (const lot of lots) {
      try {
        const before = await this.snapshotRepo.findOne({ where: { lotId: lot.id } });
        const snap = await this.snapshotLotForPublication(lot, actorId);
        if (snap && !before) created++;
        else skipped++;
      } catch (e) {
        // Erreur métier (ex. aucune règle) : tracée CRITICAL + audit, n'abandonne pas la vente.
        failed++;
        this.logger.error(
          `[CommissionV2][CRITICAL] snapshot échoué lot ${lot.id} (vente ${saleId}) : ${(e as Error).message}`,
        );
        await this.writeAudit({
          event: 'snapshot_failed',
          saleId,
          lotId: lot.id,
          categoryId: lot.categoryId ?? null,
          performedBy: actorId ?? null,
          note: (e as Error).message?.slice(0, 280),
        });
      }
    }
    this.logger.log(
      `[CommissionV2] snapshotSaleLots(${saleId}): created=${created} skipped=${skipped} failed=${failed}`,
    );
    return { created, skipped, failed, disabled: false };
  }

  private async writeOverrideAudit(entry: Partial<CommissionOverrideAudit>): Promise<void> {
    try {
      await this.overrideRepo.save(this.overrideRepo.create(entry));
    } catch (e) {
      this.logger.warn(`[CommissionV2] override audit write failed: ${(e as Error).message}`);
    }
  }

  /**
   * PHASE 7 — Calcul financier à la clôture depuis le snapshot (jamais la règle live).
   * Retourne null si flag OFF ou pas de snapshot (→ l'appelant garde le legacy).
   * Inclut le traçage avant (legacy) / après (v2) / différence acheteur.
   */
  async computeClosingCommission(lot: any): Promise<ClosingCommission | null> {
    if (!this.config.isV2Enabled()) return null;
    const lotId = lot?.id;
    if (!lotId) return null;
    const snap = await this.snapshotRepo.findOne({ where: { lotId } });
    if (!snap) return null;

    const adjPrice = Number(
      lot.current_price || lot.currentPrice || lot.starting_price || lot.startingPrice || 0,
    );
    const buyerRate = Number(snap.buyerRate);
    const sellerRate = Number(snap.sellerRate);

    const buyerFeeAmount = PricingRuleEngine.computeBuyerFee(
      adjPrice,
      buyerRate,
      Number(snap.minFeeBuyer),
      snap.maxFeeBuyer != null ? Number(snap.maxFeeBuyer) : null,
    );
    const sellerFeeAmount = PricingRuleEngine.computeSellerFee(
      adjPrice,
      sellerRate,
      Number(snap.minFeeSeller),
      snap.maxFeeSeller != null ? Number(snap.maxFeeSeller) : null,
    );
    const platformRevenue = Math.round((buyerFeeAmount + sellerFeeAmount) * 1000) / 1000;

    const isNewItem = String(lot.condition || '').toLowerCase() === 'neuf';
    const { vatAmount } = PricingRuleEngine.computeVat(adjPrice, buyerFeeAmount, !!snap.vatApplicable, isNewItem);

    // PHASE 7 — avant (legacy) / après (v2) / diff (acheteur)
    const legacyBuyerFeePercent = Number(lot.buyer_fee_percent || lot.buyerFeePercent || 0);
    const legacyBuyerFeeAmount = Math.round((adjPrice * legacyBuyerFeePercent) / 100 * 1000) / 1000;
    const buyerFeeDiff = Math.round((buyerFeeAmount - legacyBuyerFeeAmount) * 1000) / 1000;

    await this.writeAudit({
      event: 'closing_applied',
      saleId: snap.saleId,
      lotId: snap.lotId,
      categoryId: snap.categoryId,
      sourceRuleId: snap.pricingRuleId,
      sourceRuleLabel: snap.pricingRuleLabel,
      buyerRate,
      sellerRate,
      buyerFeeAmount,
      sellerFeeAmount,
      platformRevenue,
      note: `adj=${adjPrice} | before(legacy ${legacyBuyerFeePercent}%)=${legacyBuyerFeeAmount} | after(v2)=${buyerFeeAmount} | diff=${buyerFeeDiff}`,
    });

    return {
      source: 'v2-snapshot',
      buyerFeePercent: Number(snap.buyerFeePercent),
      buyerFeeAmount,
      sellerFeePercent: Number(snap.sellerFeePercent),
      sellerFeeAmount,
      platformRevenue,
      vatAmount,
      pricingRuleId: snap.pricingRuleId,
      legacyBuyerFeePercent,
      legacyBuyerFeeAmount,
      buyerFeeDiff,
    };
  }

  // ───────────────────── PHASE 4 — RÉSOLVEUR CANONIQUE (source unique) ─────────────────────

  /**
   * Charge le contexte de résolution — DÉLÉGUÉ à PricingContextLoader (source unique, DRY).
   * ARCHITECTURE CIBLE : pricing_rules.category_uuid + hiérarchie categories, mapping en fallback.
   */
  private async buildResolveCtx() {
    return this.contextLoader.load();
  }

  /**
   * PALIER 2.5 — V2 est-il le moteur OFFICIEL (autoritaire sur le settlement) ?
   * = COMMISSION_ENGINE_V2_ENABLED. Quand true, le flux de paiement fait piloter
   * l'argent par le résolveur V2 (F0 devient comparateur). Défaut false.
   */
  isV2Official(): boolean {
    return this.config.isV2Enabled();
  }

  /**
   * Résolveur canonique UNIQUE du taux de commission VENDEUR d'une catégorie.
   * Ordre EXACT → PARENT → GLOBAL → NONE ; buyerRate toujours 0.
   *
   * V2.1 — read-through cache mémoire : si le cache est chaud pour la catégorie, aucune
   * requête SQL. Le résultat est STRICTEMENT identique à la résolution directe (perf only).
   */
  async resolveSellerCommissionRule(
    categoryId: string | null,
    effectiveDate: Date = new Date(),
  ): Promise<SellerCommissionResolution & { defaultConflict: boolean }> {
    const t0 = Date.now();
    // Chemin caché : uniquement à la date « maintenant » (le cache n'anticipe pas les bornes futures).
    const now = Math.abs(effectiveDate.getTime() - Date.now()) < 1000;
    if (categoryId && now && this.config.isRuleCacheEnabled()) {
      const cached = await this.ruleCache.get(categoryId);
      if (cached) {
        const out = { ...cached.resolution, defaultConflict: cached.defaultConflict };
        this.logResolution(categoryId, out, true, Date.now() - t0);
        return out;
      }
    }
    const ctx = await this.buildResolveCtx();
    const out = { ...resolveSellerCommission(categoryId, ctx, effectiveDate), defaultConflict: ctx.defaultConflict };
    this.logResolution(categoryId, out, false, Date.now() - t0);
    return out;
  }

  /**
   * PHASE 9 (V2.1) — Log STRUCTURÉ d'une résolution (auditable). Niveau debug pour ne pas
   * polluer les logs de production ; chaque champ est explicite (source, règle, durée, cache…).
   */
  private logResolution(
    categoryId: string | null,
    res: SellerCommissionResolution,
    cacheHit: boolean,
    durationMs: number,
  ): void {
    this.logger.debug(
      JSON.stringify({
        engine: 'CommissionV2',
        category: categoryId,
        resolution: res.resolutionType,
        source: res.source,
        ruleId: res.ruleId,
        sellerRatePercent: res.sellerRatePercent,
        buyerRate: 0,
        durationMs,
        cacheHit,
        shadow: this.config.isShadowMode(),
        fallback: res.source === 'mapping',
      }),
    );
  }

  /**
   * PHASE 5/17 — Rapport de couverture : chaque catégorie résout-elle une règle ?
   * Cibles prod : none=0, conflict=false, rulesWithBuyerRate=0.
   */
  async getCoverageReport(): Promise<{
    totalCategories: number; exact: number; parent: number; global: number; none: number;
    conflict: boolean; rulesWithBuyerRate: number; unresolved: Array<{ id: string; label: string | null }>;
    // PHASE 4 — suivi de migration d'architecture (provenance des règles résolues).
    directRules: number; mappingRules: number;
    sourceDirect: number; sourceMapping: number; sourceGlobal: number;
    directResolutionPct: number; fallbackMappingPct: number;
  }> {
    const ctx = await this.buildResolveCtx();
    const cats: Array<{ id: string; name_fr: string | null }> = await this.dataSource.query(
      `SELECT id, name_fr FROM mazadtn.categories`,
    );
    let exact = 0, parent = 0, global = 0, none = 0;
    let sourceDirect = 0, sourceMapping = 0, sourceGlobal = 0;
    const unresolved: Array<{ id: string; label: string | null }> = [];
    for (const c of cats) {
      const r = resolveSellerCommission(c.id, ctx);
      if (r.resolutionType === 'EXACT') exact++;
      else if (r.resolutionType === 'PARENT') parent++;
      else if (r.resolutionType === 'GLOBAL') global++;
      else { none++; unresolved.push({ id: c.id, label: c.name_fr ?? null }); }
      if (r.source === 'direct') sourceDirect++;
      else if (r.source === 'mapping') sourceMapping++;
      else if (r.source === 'global') sourceGlobal++;
    }
    let rulesWithBuyerRate = 0;
    for (const r of ctx.rulesById.values()) if (Number(r.buyerRate) > 0) rulesWithBuyerRate++;
    // % de résolution « directe ou globale » (architecture cible) vs fallback mapping (compat).
    const nonGlobalResolved = sourceDirect + sourceMapping; // catégories couvertes par une règle spécifique
    const total = cats.length || 1;
    return {
      totalCategories: cats.length, exact, parent, global, none,
      conflict: ctx.defaultConflict, rulesWithBuyerRate, unresolved,
      directRules: ctx.directRulesCount, mappingRules: ctx.mappingRulesCount,
      sourceDirect, sourceMapping, sourceGlobal,
      directResolutionPct: Math.round(((sourceDirect + sourceGlobal) / total) * 10000) / 100,
      fallbackMappingPct: nonGlobalResolved === 0 ? 0 : Math.round((sourceMapping / total) * 10000) / 100,
    };
  }

  // ─────────────── PHASE 9 — MOTEUR STRICTEMENT LECTURE SEULE (règles) ───────────────
  // Les mutations de pricing_rules (seed global, normalisation buyer_rate=0, migration
  // category_id INT → category_uuid, désactivation des règles legacy) ont été DÉPLACÉES
  // dans PricingMigrationService, exécuté UNIQUEMENT au moment des migrations. Le moteur
  // ne fait plus que RÉSOUDRE (resolveRuleForLot / resolveSellerCommissionRule) et CALCULER
  // (computeClosingCommission / shadowCompareSellerCommission), sans jamais écrire de règle.

  /**
   * PHASE 6/10 — BRANCHEMENT SHADOW du résolveur canonique au flux financier réel.
   * Exécuté EN PARALLÈLE du calcul F0 actif (dans createFromLot), il :
   *   - résout le taux VENDEUR canonique par catégorie (EXACT→PARENT→GLOBAL) ;
   *   - calcule commission + net vendeur V2 (acheteur = 0) ;
   *   - compare au F0 actif et journalise l'écart dans l'audit trail (typé SHADOW) ;
   *   - NE MODIFIE AUCUN montant de production (non décisionnaire).
   * No-op (null) si le mode shadow est OFF → totalement inerte tant qu'il n'est pas activé.
   * N'écrit JAMAIS dans commission_snapshots (pas d'écrasement du snapshot actif).
   */
  async shadowCompareSellerCommission(
    lot: any,
    adjPrice: number,
    f0: { sellerRatePercent: number; commissionAmount: number; sellerNetAmount: number },
  ): Promise<ShadowComparison | null> {
    if (!this.config.isShadowMode()) return null;
    const lotId = lot?.id ?? null;
    const saleId = lot?.sale_id ?? lot?.saleId ?? null;
    const categoryId = lot?.category_id ?? lot?.categoryId ?? null;

    let resolution: (SellerCommissionResolution & { defaultConflict: boolean }) | null = null;
    try {
      resolution = await this.resolveSellerCommissionRule(categoryId);
    } catch (e) {
      this.logger.warn(`[CommissionV2][shadow] résolution échouée lot ${lotId}: ${(e as Error).message}`);
      return null;
    }

    const round3 = (n: number) => Math.round(n * 1000) / 1000;
    const adj = Number(adjPrice) || 0;
    const v2SellerRatePercent = resolution.sellerRatePercent;
    const v2CommissionAmount = round3((adj * Number(resolution.sellerRate)));
    const v2SellerNetAmount = round3(adj - v2CommissionAmount); // acheteur paie adj, commission déduite du vendeur

    const legacySellerRatePercent = Number(f0.sellerRatePercent) || 0;
    const legacyCommissionAmount = Number(f0.commissionAmount) || 0;
    const legacySellerNetAmount = Number(f0.sellerNetAmount) || 0;
    const differenceAmount = round3(v2CommissionAmount - legacyCommissionAmount);

    const cmp: ShadowComparison = {
      lotId,
      saleId,
      categoryId,
      resolutionType: resolution.resolutionType,
      ruleId: resolution.ruleId,
      adjudicationPrice: adj,
      legacySellerRatePercent,
      v2SellerRatePercent,
      legacyCommissionAmount,
      v2CommissionAmount,
      legacySellerNetAmount,
      v2SellerNetAmount,
      buyerFeeLegacy: 0,
      buyerFeeV2: 0,
      differenceAmount,
      shadowMode: true,
    };

    await this.writeAudit({
      event: 'shadow_compare',
      saleId,
      lotId,
      categoryId,
      sourceRuleId: resolution.ruleId,
      sourceRuleLabel: resolution.label,
      buyerRate: 0,
      sellerRate: Number(resolution.sellerRate),
      note: `SHADOW ${resolution.resolutionType} f0=${legacySellerRatePercent}%/${legacyCommissionAmount} v2=${v2SellerRatePercent}%/${v2CommissionAmount} diff=${differenceAmount} buyerV2=0`,
    });
    this.logger.log(
      `[CommissionV2][SHADOW] lot ${lotId} cat=${categoryId} f0=${legacySellerRatePercent}% v2=${v2SellerRatePercent}% diff=${differenceAmount} (NON décisionnaire)`,
    );
    return cmp;
  }
}
