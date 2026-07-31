import {
  Injectable,
  Logger,
  OnModuleInit,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { PricingRule } from './entities/pricing-rule.entity';
import { LotPricingSnapshot } from './entities/lot-pricing-snapshot.entity';
import { PricingAuditLog } from './entities/pricing-audit-log.entity';
import { PricingRuleEngine } from './pricing-rule.engine';

const SEEDS: Partial<PricingRule>[] = [
  {
    label: 'Règle globale (défaut)',
    categoryId: null,
    isDefault: true,
    buyerRate: 0.12,
    buyerRateMin: 0.05,
    buyerRateMax: 0.20,
    minFeeBuyer: 10,
    maxFeeBuyer: null,
    sellerRate: 0.03,
    sellerRateMin: 0.01,
    sellerRateMax: 0.10,
    minFeeSeller: 5,
    maxFeeSeller: null,
  },
  {
    label: 'Véhicules',
    categoryId: 1,
    isDefault: false,
    buyerRate: 0.10,
    buyerRateMin: 0.05,
    buyerRateMax: 0.15,
    minFeeBuyer: 50,
    maxFeeBuyer: 5000,
    sellerRate: 0.03,
    sellerRateMin: 0.01,
    sellerRateMax: 0.08,
    minFeeSeller: 20,
    maxFeeSeller: 2000,
  },
  {
    label: 'Immobilier',
    categoryId: 2,
    isDefault: false,
    buyerRate: 0.05,
    buyerRateMin: 0.02,
    buyerRateMax: 0.10,
    minFeeBuyer: 100,
    maxFeeBuyer: 10000,
    sellerRate: 0.02,
    sellerRateMin: 0.01,
    sellerRateMax: 0.05,
    minFeeSeller: 50,
    maxFeeSeller: 5000,
  },
  {
    label: 'Industriel',
    categoryId: 3,
    isDefault: false,
    buyerRate: 0.10,
    buyerRateMin: 0.05,
    buyerRateMax: 0.15,
    minFeeBuyer: 30,
    maxFeeBuyer: 3000,
    sellerRate: 0.03,
    sellerRateMin: 0.01,
    sellerRateMax: 0.08,
    minFeeSeller: 15,
    maxFeeSeller: null,
  },
  {
    label: 'Médical',
    categoryId: 4,
    isDefault: false,
    buyerRate: 0.12,
    buyerRateMin: 0.05,
    buyerRateMax: 0.18,
    minFeeBuyer: 20,
    maxFeeBuyer: null,
    sellerRate: 0.03,
    sellerRateMin: 0.01,
    sellerRateMax: 0.08,
    minFeeSeller: 10,
    maxFeeSeller: null,
  },
  {
    label: 'Mobilier & Déco',
    categoryId: 5,
    isDefault: false,
    buyerRate: 0.15,
    buyerRateMin: 0.08,
    buyerRateMax: 0.25,
    minFeeBuyer: 5,
    maxFeeBuyer: null,
    sellerRate: 0.05,
    sellerRateMin: 0.02,
    sellerRateMax: 0.10,
    minFeeSeller: 3,
    maxFeeSeller: null,
  },
  {
    label: 'Agriculture',
    categoryId: 6,
    isDefault: false,
    buyerRate: 0.10,
    buyerRateMin: 0.05,
    buyerRateMax: 0.15,
    minFeeBuyer: 10,
    maxFeeBuyer: null,
    sellerRate: 0.03,
    sellerRateMin: 0.01,
    sellerRateMax: 0.08,
    minFeeSeller: 5,
    maxFeeSeller: null,
  },
  {
    label: 'Informatique & Électronique',
    categoryId: 7,
    isDefault: false,
    buyerRate: 0.15,
    buyerRateMin: 0.08,
    buyerRateMax: 0.25,
    minFeeBuyer: 5,
    maxFeeBuyer: 2000,
    sellerRate: 0.05,
    sellerRateMin: 0.02,
    sellerRateMax: 0.10,
    minFeeSeller: 3,
    maxFeeSeller: 1000,
  },
];

@Injectable()
export class PricingLockService implements OnModuleInit {
  private readonly logger = new Logger(PricingLockService.name);

  constructor(
    @InjectRepository(PricingRule)
    private readonly rulesRepo: Repository<PricingRule>,
    @InjectRepository(LotPricingSnapshot)
    private readonly snapshotsRepo: Repository<LotPricingSnapshot>,
    @InjectRepository(PricingAuditLog)
    private readonly auditRepo: Repository<PricingAuditLog>,
    private readonly dataSource: DataSource,
  ) {}

  async onModuleInit() {
    await this.createTablesIfNotExist();
    await this.seedIfEmpty();
  }

  private async createTablesIfNotExist() {
    const qr = this.dataSource.createQueryRunner();
    await qr.connect();
    try {
      await qr.query(`
        CREATE TABLE IF NOT EXISTS mazadtn.pricing_rules (
          id               SERIAL PRIMARY KEY,
          label            VARCHAR(120) NOT NULL,
          category_id      INT,
          buyer_rate       NUMERIC(6,4) NOT NULL,
          buyer_rate_min   NUMERIC(6,4) NOT NULL DEFAULT 0.01,
          buyer_rate_max   NUMERIC(6,4) NOT NULL DEFAULT 0.30,
          min_fee_buyer    NUMERIC(12,3) NOT NULL DEFAULT 0,
          max_fee_buyer    NUMERIC(12,3),
          seller_rate      NUMERIC(6,4) NOT NULL,
          seller_rate_min  NUMERIC(6,4) NOT NULL DEFAULT 0.01,
          seller_rate_max  NUMERIC(6,4) NOT NULL DEFAULT 0.15,
          min_fee_seller   NUMERIC(12,3) NOT NULL DEFAULT 0,
          max_fee_seller   NUMERIC(12,3),
          is_default       BOOLEAN NOT NULL DEFAULT FALSE,
          is_active        BOOLEAN NOT NULL DEFAULT TRUE,
          created_by       VARCHAR(100),
          created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      // Sprint Commission V2 — migration ADDITIVE (idempotente, non destructive, rollback = DROP COLUMN).
      //  - category_uuid : lien DIRECT vers categories.id (UUID) — SOURCE DE VÉRITÉ de la résolution
      //    (le résolveur lit d'abord category_uuid ; commission_category_mapping n'est plus qu'un fallback compat).
      //  - effective_from / effective_to : bornes de mise en vigueur (NULL = toujours applicable).
      await qr.query(`
        ALTER TABLE mazadtn.pricing_rules
          ADD COLUMN IF NOT EXISTS category_uuid   UUID,
          ADD COLUMN IF NOT EXISTS effective_from  TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS effective_to    TIMESTAMPTZ;
      `);

      await qr.query(`
        CREATE TABLE IF NOT EXISTS mazadtn.lot_pricing_snapshots (
          id               SERIAL PRIMARY KEY,
          lot_id           INT NOT NULL,
          pricing_rule_id  INT,
          buyer_rate       NUMERIC(6,4) NOT NULL,
          buyer_rate_min   NUMERIC(6,4) NOT NULL,
          buyer_rate_max   NUMERIC(6,4) NOT NULL,
          min_fee_buyer    NUMERIC(12,3) NOT NULL DEFAULT 0,
          max_fee_buyer    NUMERIC(12,3),
          seller_rate      NUMERIC(6,4) NOT NULL,
          seller_rate_min  NUMERIC(6,4) NOT NULL,
          seller_rate_max  NUMERIC(6,4) NOT NULL,
          min_fee_seller   NUMERIC(12,3) NOT NULL DEFAULT 0,
          max_fee_seller   NUMERIC(12,3),
          is_override      BOOLEAN NOT NULL DEFAULT FALSE,
          override_reason  VARCHAR(500),
          locked_by        VARCHAR(100),
          locked_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          CONSTRAINT uq_lot_pricing_snapshot UNIQUE (lot_id)
        );
      `);

      await qr.query(`
        CREATE TABLE IF NOT EXISTS mazadtn.pricing_audit_logs (
          id            SERIAL PRIMARY KEY,
          entity_type   VARCHAR(60) NOT NULL,
          entity_id     INT NOT NULL,
          action        VARCHAR(80) NOT NULL,
          old_values    JSONB,
          new_values    JSONB,
          performed_by  VARCHAR(100),
          reason        VARCHAR(500),
          created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      // Indexes
      await qr.query(`
        CREATE INDEX IF NOT EXISTS idx_pricing_rules_category
          ON mazadtn.pricing_rules (category_id);
      `);
      await qr.query(`
        CREATE INDEX IF NOT EXISTS idx_lot_pricing_snapshot_lot
          ON mazadtn.lot_pricing_snapshots (lot_id);
      `);
      await qr.query(`
        CREATE INDEX IF NOT EXISTS idx_pricing_audit_entity
          ON mazadtn.pricing_audit_logs (entity_type, entity_id);
      `);
    } finally {
      await qr.release();
    }
  }

  private async seedIfEmpty() {
    const count = await this.rulesRepo.count();
    if (count > 0) return;

    for (const seed of SEEDS) {
      const rule = this.rulesRepo.create({ ...seed, createdBy: 'system' });
      const saved = await this.rulesRepo.save(rule);
      await this.auditRepo.save(
        this.auditRepo.create({
          entityType: 'pricing_rule',
          entityId: saved.id,
          action: 'rule_created',
          oldValues: null,
          newValues: seed as any,
          performedBy: 'system',
          reason: 'Initial seed',
        }),
      );
    }
  }

  /** Lock pricing for a lot at publication time */
  async lockPricing(
    lotId: number,
    categoryId: number | null,
    performedBy: string,
    options?: {
      allowOverride?: boolean;
      overrideReason?: string;
      customBuyerRate?: number;
      customSellerRate?: number;
    },
  ): Promise<LotPricingSnapshot> {
    // Check immutability
    const existing = await this.snapshotsRepo.findOne({ where: { lotId } });
    if (existing) {
      await this.auditRepo.save(
        this.auditRepo.create({
          entityType: 'lot_pricing_snapshot',
          entityId: existing.id,
          action: 'snapshot_update_blocked',
          performedBy,
          reason: 'Snapshot already exists — immutable',
        }),
      );
      throw new ForbiddenException(
        `Le lot ${lotId} possède déjà un snapshot de pricing figé. Modification interdite.`,
      );
    }

    const rules = await this.rulesRepo.find({ where: { isActive: true } });
    const rule = PricingRuleEngine.resolveRule(rules, categoryId);
    if (!rule) throw new NotFoundException('Aucune règle tarifaire active trouvée.');

    const buyerRate = options?.customBuyerRate ?? Number(rule.buyerRate);
    const sellerRate = options?.customSellerRate ?? Number(rule.sellerRate);

    // Validate rate unless override explicitly allowed
    if (!options?.allowOverride) {
      const validation = PricingRuleEngine.validateRate(rule, buyerRate, sellerRate);
      if (!validation.valid) {
        throw new BadRequestException(validation.reason);
      }
    }

    const isOverride =
      options?.allowOverride === true &&
      (options?.customBuyerRate !== undefined || options?.customSellerRate !== undefined);

    const snapshot = this.snapshotsRepo.create({
      lotId,
      pricingRuleId: rule.id,
      buyerRate,
      buyerRateMin: Number(rule.buyerRateMin),
      buyerRateMax: Number(rule.buyerRateMax),
      minFeeBuyer: Number(rule.minFeeBuyer),
      maxFeeBuyer: rule.maxFeeBuyer !== null ? Number(rule.maxFeeBuyer) : null,
      sellerRate,
      sellerRateMin: Number(rule.sellerRateMin),
      sellerRateMax: Number(rule.sellerRateMax),
      minFeeSeller: Number(rule.minFeeSeller),
      maxFeeSeller: rule.maxFeeSeller !== null ? Number(rule.maxFeeSeller) : null,
      isOverride,
      overrideReason: options?.overrideReason ?? null,
      lockedBy: performedBy,
    });

    const saved = await this.snapshotsRepo.save(snapshot);

    await this.auditRepo.save(
      this.auditRepo.create({
        entityType: 'lot_pricing_snapshot',
        entityId: saved.id,
        action: isOverride ? 'snapshot_override_applied' : 'snapshot_created',
        newValues: { lotId, buyerRate, sellerRate, isOverride },
        performedBy,
        reason: options?.overrideReason,
      }),
    );

    return saved;
  }

  async getSnapshot(lotId: number): Promise<LotPricingSnapshot | null> {
    return this.snapshotsRepo.findOne({ where: { lotId } }) ?? null;
  }

  async getAllRules(): Promise<PricingRule[]> {
    return this.rulesRepo.find({ order: { isDefault: 'DESC', id: 'ASC' } });
  }

  /**
   * Crée une règle de commission RATTACHÉE À UNE CATÉGORIE (category_uuid).
   *
   * Comble le trou du paramétrage admin : jusqu'ici seul `PATCH /admin/rules/:id`
   * existait, donc une catégorie SANS règle restait figée sur la règle globale (5 %)
   * sans aucun moyen de la paramétrer depuis l'interface.
   *
   * Invariants respectés :
   *  - l'acheteur ne paie JAMAIS de commission → buyer_rate/min/max forcés à 0 ;
   *  - jamais `is_default` (la règle globale reste unique) ;
   *  - une seule règle par catégorie (conflit sinon) ;
   *  - aucun effet rétroactif : les lots déjà publiés gardent leur taux figé.
   */
  async createCategoryRule(
    input: { categoryUuid: string; label?: string; sellerRatePercent: number },
    performedBy: string,
    reason?: string,
  ): Promise<PricingRule> {
    const { categoryUuid } = input;
    if (!categoryUuid || !/^[0-9a-f-]{36}$/i.test(categoryUuid)) {
      throw new BadRequestException('categoryUuid invalide.');
    }
    const pct = Number(input.sellerRatePercent);
    if (!Number.isFinite(pct) || pct < 0 || pct > 20) {
      throw new BadRequestException(
        'sellerRatePercent doit être un nombre entre 0 et 20 (%).',
      );
    }

    // La catégorie doit exister.
    const cat = await this.dataSource.query(
      `SELECT id::text AS id, name_fr FROM mazadtn.categories WHERE id = $1 LIMIT 1`,
      [categoryUuid],
    );
    if (!cat?.[0]) throw new NotFoundException('Catégorie introuvable.');

    // Une seule règle par catégorie.
    const existing = await this.rulesRepo.findOne({
      where: { categoryUuid } as any,
    });
    if (existing) {
      throw new ConflictException(
        `Cette catégorie a déjà une règle (#${existing.id} « ${existing.label} »). Modifiez-la au lieu d'en créer une nouvelle.`,
      );
    }

    const sellerRate = Math.round((pct / 100) * 10000) / 10000; // fraction, 4 déc.
    const rule = this.rulesRepo.create({
      label: (input.label || cat[0].name_fr || 'Catégorie').slice(0, 120),
      categoryId: null,
      categoryUuid,
      buyerRate: 0 as any,
      buyerRateMin: 0 as any,
      buyerRateMax: 0 as any,
      minFeeBuyer: 0 as any,
      maxFeeBuyer: null as any,
      sellerRate: sellerRate as any,
      sellerRateMin: 0 as any,
      sellerRateMax: Math.max(0.1, sellerRate) as any,
      minFeeSeller: 0 as any,
      maxFeeSeller: null as any,
      isDefault: false,
      isActive: true,
      createdBy: performedBy,
    } as Partial<PricingRule>);

    const saved = await this.rulesRepo.save(rule);

    await this.auditRepo.save(
      this.auditRepo.create({
        entityType: 'pricing_rule',
        entityId: saved.id,
        action: 'rule_created',
        oldValues: null as any,
        newValues: {
          categoryUuid,
          categoryName: cat[0].name_fr,
          sellerRatePercent: pct,
          buyerRatePercent: 0,
        } as any,
        performedBy,
        reason: reason ?? 'Paramétrage commission par catégorie (admin)',
      }),
    );

    this.logger.log(
      `[Pricing] Règle créée #${saved.id} « ${saved.label} » → ${pct}% vendeur (catégorie ${categoryUuid}) par ${performedBy}`,
    );
    return saved;
  }

  async updateRule(
    id: number,
    updates: Partial<PricingRule>,
    performedBy: string,
    reason?: string,
  ): Promise<PricingRule> {
    const rule = await this.rulesRepo.findOne({ where: { id } });
    if (!rule) throw new NotFoundException(`Règle ${id} introuvable.`);

    const oldValues = { ...rule };
    Object.assign(rule, updates);
    const saved = await this.rulesRepo.save(rule);

    await this.auditRepo.save(
      this.auditRepo.create({
        entityType: 'pricing_rule',
        entityId: id,
        action: 'rule_updated',
        oldValues,
        newValues: updates,
        performedBy,
        reason,
      }),
    );

    return saved;
  }

  async getAuditLogs(limit = 100): Promise<PricingAuditLog[]> {
    return this.auditRepo.find({
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }
}
