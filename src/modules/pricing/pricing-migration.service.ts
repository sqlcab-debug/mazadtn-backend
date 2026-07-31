import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { PricingRule } from './entities/pricing-rule.entity';
import { CommissionAuditTrail } from './entities/commission-audit-trail.entity';
import { CommissionCategoryMapping } from './entities/commission-category-mapping.entity';

/** Bilan de la normalisation des règles (idempotente, non destructive). */
export interface NormalizationReport {
  globalRuleAction: string;
  globalRuleId: number;
  rulesTotal: number;
  buyerRateZeroedCount: number;
  specificRulesDeactivated: number;
  activeRulesWithBuyerRateAfter: number;
  activeGlobalRulesAfter: number;
}

/**
 * PHASE 9 — SERVICE DE MIGRATION TARIFAIRE (le SEUL autorisé à MUTER pricing_rules).
 *
 * Architecture cible : `categories` + `pricing_rules.category_uuid` = source de vérité,
 * `commission_category_mapping` en simple fallback destiné à disparaître.
 *
 * Ce service n'est JAMAIS appelé pendant le fonctionnement normal (aucun flux de requête).
 * Il est invoqué UNIQUEMENT lors d'une migration contrôlée (script/one-shot déploiement),
 * sur base locale/test/préproduction. Toutes les opérations sont IDEMPOTENTES, NON
 * DESTRUCTIVES (aucune suppression physique) et ROLLBACKABLES.
 *
 * Le moteur (CommissionEngineService) est, lui, strictement LECTURE SEULE.
 */
@Injectable()
export class PricingMigrationService {
  private readonly logger = new Logger(PricingMigrationService.name);

  private static readonly TARGET_SELLER = 0.05;
  private static readonly TARGET_BUYER = 0;

  constructor(
    @InjectRepository(PricingRule)
    private readonly ruleRepo: Repository<PricingRule>,
    @InjectRepository(CommissionAuditTrail)
    private readonly auditRepo: Repository<CommissionAuditTrail>,
    @InjectRepository(CommissionCategoryMapping)
    private readonly mappingRepo: Repository<CommissionCategoryMapping>,
    private readonly dataSource: DataSource,
  ) {}

  private async writeAudit(entry: Partial<CommissionAuditTrail>): Promise<void> {
    try {
      await this.auditRepo.save(this.auditRepo.create({ engineVersion: 'v2-migration', ...entry }));
    } catch (e) {
      this.logger.warn(`[PricingMigration] audit write failed: ${(e as Error).message}`);
    }
  }

  /**
   * SeedGlobalRule — garantit UNE règle globale (category_uuid NULL) à 5 % / 0 % / active.
   * Idempotent + non destructif : dédoublonne (désactive les défauts surnuméraires),
   * normalise l'existant, ou crée. Historique conservé.
   */
  async seedGlobalRule(actorId?: string | null): Promise<{ action: string; ruleId: number }> {
    const TARGET_SELLER = PricingMigrationService.TARGET_SELLER;
    const TARGET_BUYER = PricingMigrationService.TARGET_BUYER;
    const rules = await this.ruleRepo.find();
    const defaults = rules.filter((r) => r.isDefault);
    const activeDefaults = defaults.filter((r) => r.isActive).sort((a, b) => a.id - b.id);
    let action = 'unchanged';
    let keep = activeDefaults[0] ?? [...defaults].sort((a, b) => a.id - b.id)[0] ?? null;
    if (activeDefaults.length > 1) {
      for (const r of activeDefaults) {
        if (keep && r.id !== keep.id) {
          r.isActive = false;
          await this.ruleRepo.save(r);
        }
      }
      action = 'deduped';
    }
    if (!keep) {
      const newRule = this.ruleRepo.create({
        label: 'Règle globale MazadTN', categoryId: null,
        buyerRate: TARGET_BUYER, buyerRateMin: 0, buyerRateMax: 0,
        minFeeBuyer: 0, maxFeeBuyer: null,
        sellerRate: TARGET_SELLER, sellerRateMin: 0, sellerRateMax: 0.2,
        minFeeSeller: 0, maxFeeSeller: null,
        isDefault: true, isActive: true, createdBy: actorId ?? 'commission-v2-seed',
      } as any) as unknown as PricingRule;
      keep = await this.ruleRepo.save(newRule);
      action = 'created';
    } else {
      let changed = false;
      if (!keep.isDefault) { keep.isDefault = true; changed = true; }
      if (!keep.isActive) { keep.isActive = true; changed = true; }
      if (Number(keep.sellerRate) !== TARGET_SELLER) { keep.sellerRate = TARGET_SELLER as any; changed = true; }
      if (Number(keep.buyerRate) !== TARGET_BUYER) { keep.buyerRate = TARGET_BUYER as any; changed = true; }
      if (changed) { keep = await this.ruleRepo.save(keep); if (action === 'unchanged') action = 'normalized'; }
    }
    // La règle globale ne doit JAMAIS être rattachée à une catégorie UUID.
    await this.dataSource
      .query(`UPDATE mazadtn.pricing_rules SET category_uuid = NULL WHERE id = $1 AND category_uuid IS NOT NULL`, [keep!.id])
      .catch(() => undefined);
    await this.writeAudit({
      event: 'global_rule_ensured',
      note: `action=${action} sellerRate=${TARGET_SELLER} buyerRate=${TARGET_BUYER} ruleId=${keep!.id}`,
      performedBy: actorId ?? null,
    });
    this.logger.log(`[PricingMigration] seedGlobalRule → ${action} (ruleId=${keep!.id}, seller=5% buyer=0%)`);
    return { action, ruleId: keep!.id };
  }

  /**
   * NormalizeRules — buyer_rate = 0 partout, règle globale 5 %/0 % active, règles
   * spécifiques (non défaut) désactivées. Idempotent, non destructif, audité.
   */
  async normalizeRules(
    actorId?: string | null,
    opts?: { deactivateSpecific?: boolean },
  ): Promise<NormalizationReport> {
    const deactivateSpecific = opts?.deactivateSpecific !== false;
    const g = await this.seedGlobalRule(actorId);

    const rules = await this.ruleRepo.find();
    let buyerRateZeroedCount = 0;
    let specificRulesDeactivated = 0;

    for (const r of rules) {
      let changed = false;
      const note: string[] = [];
      if (Number(r.buyerRate) !== 0) { r.buyerRate = 0 as any; buyerRateZeroedCount++; changed = true; note.push('buyer_rate→0'); }
      if ((r as any).buyerRateMin != null && Number((r as any).buyerRateMin) !== 0) { (r as any).buyerRateMin = 0 as any; changed = true; note.push('buyer_min→0'); }
      if ((r as any).buyerRateMax != null && Number((r as any).buyerRateMax) !== 0) { (r as any).buyerRateMax = 0 as any; changed = true; note.push('buyer_max→0'); }
      if (deactivateSpecific && !r.isDefault && r.isActive) { r.isActive = false; specificRulesDeactivated++; changed = true; note.push('specific→inactive'); }
      if (changed) {
        await this.ruleRepo.save(r);
        await this.writeAudit({
          event: 'rule_normalized', sourceRuleId: r.id, sourceRuleLabel: r.label ?? null,
          buyerRate: 0, sellerRate: Number(r.sellerRate), performedBy: actorId ?? null, note: `normalize ${note.join(',')}`,
        });
      }
    }

    const after = await this.ruleRepo.find();
    const activeRulesWithBuyerRateAfter = after.filter((r) => r.isActive && Number(r.buyerRate) > 0).length;
    const activeGlobalRulesAfter = after.filter((r) => r.isDefault && r.isActive).length;
    this.logger.log(
      `[PricingMigration] normalizeRules → global=${g.action}(#${g.ruleId}) buyerZeroed=${buyerRateZeroedCount} specificOff=${specificRulesDeactivated} | after: activeBuyer>0=${activeRulesWithBuyerRateAfter} activeGlobals=${activeGlobalRulesAfter}`,
    );
    return {
      globalRuleAction: g.action, globalRuleId: g.ruleId, rulesTotal: rules.length,
      buyerRateZeroedCount, specificRulesDeactivated, activeRulesWithBuyerRateAfter, activeGlobalRulesAfter,
    };
  }

  /**
   * MigrateUUIDRules — PONT (Phase 3) : recopie les rattachements de règles issus de
   * `commission_category_mapping` (categoryId UUID → ruleId) vers `pricing_rules.category_uuid`,
   * afin que la résolution devienne DIRECTE. Idempotent (n'écrase jamais un category_uuid déjà posé).
   * Une règle mappée à PLUSIEURS catégories est signalée (conflit → split manuel), jamais forcée.
   * Rollback : `rollbackUUIDRules()`.
   */
  async migrateUUIDRules(
    actorId?: string | null,
  ): Promise<{ migrated: number; skipped: number; conflicts: number; details: string[] }> {
    const maps = await this.mappingRepo.find();
    let migrated = 0, skipped = 0, conflicts = 0;
    const details: string[] = [];
    const assignedThisPass = new Map<number, string>();
    for (const m of maps) {
      const cur = await this.dataSource.query(
        `SELECT category_uuid FROM mazadtn.pricing_rules WHERE id = $1 LIMIT 1`,
        [m.pricingRuleId],
      );
      const existing = cur?.[0]?.category_uuid ?? null;
      if (existing) { skipped++; continue; }
      if (assignedThisPass.has(m.pricingRuleId)) {
        conflicts++;
        details.push(`rule#${m.pricingRuleId} mappée à plusieurs catégories — split manuel requis`);
        continue;
      }
      await this.dataSource.query(
        `UPDATE mazadtn.pricing_rules SET category_uuid = $1, updated_at = now() WHERE id = $2 AND category_uuid IS NULL`,
        [m.categoryId, m.pricingRuleId],
      );
      assignedThisPass.set(m.pricingRuleId, m.categoryId);
      migrated++;
      await this.writeAudit({
        event: 'rule_uuid_migrated', sourceRuleId: m.pricingRuleId, categoryId: m.categoryId,
        performedBy: actorId ?? null, note: 'mapping→category_uuid',
      });
    }
    this.logger.log(`[PricingMigration] migrateUUIDRules → migrated=${migrated} skipped=${skipped} conflicts=${conflicts}`);
    return { migrated, skipped, conflicts, details };
  }

  /** Rollback de migrateUUIDRules : remet à NULL les category_uuid non-globaux migrés. */
  async rollbackUUIDRules(actorId?: string | null): Promise<{ reverted: number }> {
    const res = await this.dataSource.query(
      `UPDATE mazadtn.pricing_rules SET category_uuid = NULL, updated_at = now()
         WHERE category_uuid IS NOT NULL AND is_default = false`,
    );
    const reverted = Array.isArray(res) && res[1] != null ? Number(res[1]) : 0;
    await this.writeAudit({ event: 'rule_uuid_rollback', performedBy: actorId ?? null, note: 'category_uuid→NULL (non-default)' });
    this.logger.log(`[PricingMigration] rollbackUUIDRules → reverted category_uuid on non-default rules`);
    return { reverted };
  }

  /**
   * DeactivateLegacyRules — désactive (jamais supprime) les règles LEGACY résiduelles :
   * non-défaut, sans category_uuid (donc non résolubles par l'architecture cible → poussent
   * la catégorie vers GLOBAL 5 %). Historique conservé.
   */
  async deactivateLegacyRules(actorId?: string | null): Promise<{ deactivated: number }> {
    const rows: Array<{ id: number; label: string | null }> = await this.dataSource.query(
      `SELECT id, label FROM mazadtn.pricing_rules
        WHERE is_active = true AND is_default = false AND category_uuid IS NULL`,
    );
    for (const r of rows) {
      await this.dataSource.query(
        `UPDATE mazadtn.pricing_rules SET is_active = false, updated_at = now() WHERE id = $1`,
        [r.id],
      );
      await this.writeAudit({
        event: 'legacy_rule_deactivated', sourceRuleId: r.id, sourceRuleLabel: r.label ?? null,
        performedBy: actorId ?? null, note: 'category_uuid NULL & non-default',
      });
    }
    this.logger.log(`[PricingMigration] deactivateLegacyRules → deactivated=${rows.length}`);
    return { deactivated: rows.length };
  }

  /**
   * Migration COMPLÈTE d'architecture (ordre déterministe, rollbackable) :
   *   1. seedGlobalRule (5 %/0 % global) ;
   *   2. migrateUUIDRules (mapping → category_uuid) ;
   *   3. normalizeRules (buyer=0 partout, spécifiques désactivées) ;
   *   4. deactivateLegacyRules (règles legacy sans UUID).
   * À exécuter UNIQUEMENT en migration contrôlée (jamais en prod depuis un flux normal).
   */
  async runFullArchitectureMigration(actorId?: string | null): Promise<{
    global: { action: string; ruleId: number };
    uuid: { migrated: number; skipped: number; conflicts: number; details: string[] };
    normalize: NormalizationReport;
    legacy: { deactivated: number };
  }> {
    const global = await this.seedGlobalRule(actorId);
    const uuid = await this.migrateUUIDRules(actorId);
    const normalize = await this.normalizeRules(actorId);
    const legacy = await this.deactivateLegacyRules(actorId);
    return { global, uuid, normalize, legacy };
  }
}
