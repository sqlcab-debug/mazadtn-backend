import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CommissionCategoryMapping } from './entities/commission-category-mapping.entity';
import { ResolveCtx, PricingRuleLite } from './commission-resolver';

/** Contexte de résolution enrichi de métadonnées de supervision (lecture seule). */
export interface LoadedResolveContext extends ResolveCtx {
  defaultConflict: boolean;
  directRulesCount: number;
  mappingRulesCount: number;
  categoriesCount: number;
}

/**
 * PHASE 1 (V2.1) — SOURCE UNIQUE de chargement du contexte de résolution (SOLID / DRY).
 *
 * Charge, en LECTURE SEULE, tout ce dont le résolveur canonique a besoin :
 *   - pricing_rules (SQL brut → lit category_uuid/effective_* sans coupler l'entité) ;
 *   - hiérarchie categories (parent_id) ;
 *   - commission_category_mapping (fallback compat).
 *
 * Utilisé par CommissionEngineService, CommissionRuleCache et PricingDiagnosticsService :
 * aucune duplication de la logique de chargement.
 */
@Injectable()
export class PricingContextLoader {
  constructor(
    @InjectRepository(CommissionCategoryMapping)
    private readonly mappingRepo: Repository<CommissionCategoryMapping>,
    private readonly dataSource: DataSource,
  ) {}

  async load(): Promise<LoadedResolveContext> {
    // SQL brut pour lire category_uuid/effective_* sans modifier l'entité PricingRule.
    let rows: any[];
    try {
      rows = await this.dataSource.query(
        `SELECT id, label, seller_rate, buyer_rate, is_default, is_active,
                category_uuid, effective_from, effective_to, updated_at
           FROM mazadtn.pricing_rules`,
      );
    } catch {
      // Colonnes additives absentes (migration pas encore appliquée) → dégradé sans category_uuid.
      rows = await this.dataSource.query(
        `SELECT id, label, seller_rate, buyer_rate, is_default, is_active, updated_at
           FROM mazadtn.pricing_rules`,
      );
    }

    const rulesById = new Map<number, PricingRuleLite>();
    const rulesByCategoryUuid = new Map<string, PricingRuleLite>();
    for (const r of rows) {
      const lite: PricingRuleLite = {
        id: Number(r.id),
        label: r.label,
        sellerRate: Number(r.seller_rate),
        buyerRate: Number(r.buyer_rate),
        isDefault: !!r.is_default,
        isActive: !!r.is_active,
        updatedAt: r.updated_at ?? null,
        effectiveFrom: r.effective_from ?? null,
        effectiveTo: r.effective_to ?? null,
      };
      rulesById.set(lite.id, lite);
      if (r.category_uuid && lite.isActive) rulesByCategoryUuid.set(String(r.category_uuid), lite);
    }

    const activeGlobals = rows.filter((r) => !r.category_uuid && r.is_default && r.is_active);
    const globalRule = activeGlobals.length === 1 ? rulesById.get(Number(activeGlobals[0].id)) ?? null : null;

    const maps = await this.mappingRepo.find();
    const mapping = new Map<string, number>(maps.map((m) => [m.categoryId, m.pricingRuleId]));

    const cats: Array<{ id: string; parent_id: string | null }> = await this.dataSource.query(
      `SELECT id, parent_id FROM mazadtn.categories`,
    );
    const parentOf = new Map<string, string | null>(cats.map((c) => [c.id, c.parent_id ?? null]));

    return {
      rulesByCategoryUuid,
      mapping,
      parentOf,
      rulesById,
      globalRule,
      defaultConflict: activeGlobals.length > 1,
      directRulesCount: rulesByCategoryUuid.size,
      mappingRulesCount: mapping.size,
      categoriesCount: cats.length,
    };
  }

  /** Liste (id, label FR) des catégories — pour la couverture et le warmup du cache. */
  async loadCategories(): Promise<Array<{ id: string; label: string | null }>> {
    const cats: Array<{ id: string; name_fr: string | null }> = await this.dataSource.query(
      `SELECT id, name_fr FROM mazadtn.categories`,
    );
    return cats.map((c) => ({ id: c.id, label: c.name_fr ?? null }));
  }
}
