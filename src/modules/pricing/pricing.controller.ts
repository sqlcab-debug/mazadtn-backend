import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Query,
  Body,
  ParseIntPipe,
  DefaultValuePipe,
  ParseFloatPipe,
  ParseBoolPipe,
  UseGuards,
} from '@nestjs/common';
import { PricingLockService } from './pricing-lock.service';
import { PricingRuleEngine } from './pricing-rule.engine';
import { PricingDiagnosticsService } from './pricing-diagnostics.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';

@Controller('pricing')
export class PricingController {
  constructor(
    private readonly pricingLockService: PricingLockService,
    private readonly diagnostics: PricingDiagnosticsService,
  ) {}

  // ─── Public endpoints ─────────────────────────────────────────────────────

  @Get('lot/:lotId')
  async getLotPricing(
    @Param('lotId', ParseIntPipe) lotId: number,
    @Query('price', new DefaultValuePipe(0), ParseFloatPipe) price: number,
    @Query('vat', new DefaultValuePipe(false), ParseBoolPipe) vat: boolean,
    @Query('condition') condition?: string,
  ) {
    const snapshot = await this.pricingLockService.getSnapshot(lotId);
    if (!snapshot) return null;
    return PricingRuleEngine.buildDisplayFromSnapshot(lotId, price, vat, snapshot, condition);
  }

  @Get('lot/:lotId/bid-preview')
  async getBidPreview(
    @Param('lotId', ParseIntPipe) lotId: number,
    @Query('amount', new DefaultValuePipe(0), ParseFloatPipe) amount: number,
    @Query('vat', new DefaultValuePipe(false), ParseBoolPipe) vat: boolean,
    @Query('condition') condition?: string,
  ) {
    const snapshot = await this.pricingLockService.getSnapshot(lotId);
    if (!snapshot) return null;
    return PricingRuleEngine.buildBidPreview(lotId, amount, vat, snapshot, condition);
  }

  // ─── Seller/Admin: auto-lock on lot publication ───────────────────────────

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SELLER, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('auto-lock/:lotId')
  async autoLock(
    @Param('lotId', ParseIntPipe) lotId: number,
    @Body() body: { categoryId?: number; performedBy?: string },
  ) {
    return this.pricingLockService.lockPricing(
      lotId,
      body.categoryId ?? null,
      body.performedBy ?? 'system',
    );
  }

  // ─── Admin-only endpoints ─────────────────────────────────────────────────

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/rules')
  async getAllRules() {
    return this.pricingLockService.getAllRules();
  }

  /**
   * Crée une règle de commission pour UNE catégorie (paramétrage depuis l'admin).
   * Une catégorie sans règle reste sur la globale (5 %) : cet endpoint permet enfin
   * de la paramétrer. Acheteur toujours 0 %. Aucun effet rétroactif.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/rules')
  async createCategoryRule(
    @Body()
    body: {
      categoryUuid: string;
      label?: string;
      sellerRatePercent: number;
      performedBy?: string;
      reason?: string;
    },
  ) {
    const { performedBy, reason, ...input } = body;
    return this.pricingLockService.createCategoryRule(
      input,
      performedBy ?? 'admin',
      reason,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch('admin/rules/:id')
  async updateRule(
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body: {
      buyerRate?: number;
      sellerRate?: number;
      buyerRateMin?: number;
      buyerRateMax?: number;
      sellerRateMin?: number;
      sellerRateMax?: number;
      minFeeBuyer?: number;
      maxFeeBuyer?: number | null;
      minFeeSeller?: number;
      maxFeeSeller?: number | null;
      isActive?: boolean;
      performedBy?: string;
      reason?: string;
    },
  ) {
    const { performedBy, reason, ...updates } = body;
    return this.pricingLockService.updateRule(id, updates, performedBy ?? 'admin', reason);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/lock/:lotId')
  async adminLock(
    @Param('lotId', ParseIntPipe) lotId: number,
    @Body()
    body: {
      categoryId?: number;
      performedBy?: string;
      allowOverride?: boolean;
      overrideReason?: string;
      customBuyerRate?: number;
      customSellerRate?: number;
    },
  ) {
    return this.pricingLockService.lockPricing(
      lotId,
      body.categoryId ?? null,
      body.performedBy ?? 'admin',
      {
        allowOverride: body.allowOverride,
        overrideReason: body.overrideReason,
        customBuyerRate: body.customBuyerRate,
        customSellerRate: body.customSellerRate,
      },
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/audit')
  async getAuditLogs(
    @Query('limit', new DefaultValuePipe(100), ParseIntPipe) limit: number,
  ) {
    return this.pricingLockService.getAuditLogs(limit);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/preview')
  async adminPreview(
    @Query('amount', new DefaultValuePipe(0), ParseFloatPipe) amount: number,
    @Query('buyerRate', new DefaultValuePipe(0.12), ParseFloatPipe) buyerRate: number,
    @Query('sellerRate', new DefaultValuePipe(0.03), ParseFloatPipe) sellerRate: number,
    @Query('minFeeBuyer', new DefaultValuePipe(0), ParseFloatPipe) minFeeBuyer: number,
    @Query('maxFeeBuyer', new DefaultValuePipe(0), ParseFloatPipe) maxFeeBuyerRaw: number,
    @Query('vat', new DefaultValuePipe(false), ParseBoolPipe) vat: boolean,
    @Query('condition') condition?: string,
  ) {
    const maxFeeBuyer = maxFeeBuyerRaw > 0 ? maxFeeBuyerRaw : null;
    const isNewItem = String(condition || '').toLowerCase() === 'neuf';
    const buyerFee = PricingRuleEngine.computeBuyerFee(amount, buyerRate, minFeeBuyer, maxFeeBuyer);
    const sellerFee = PricingRuleEngine.computeSellerFee(amount, sellerRate, 0, null);
    const { vatAmount, vatBase } = PricingRuleEngine.computeVat(amount, buyerFee, vat, isNewItem);
    return {
      amount, buyerRate, sellerRate,
      buyerFee, sellerFee, vatAmount, vatBase,
      buyerTotal: amount + buyerFee,
      buyerTotalWithVat: amount + buyerFee + vatAmount,
      sellerNet: amount - sellerFee,
    };
  }

  // ─── V2.1 — Diagnostics moteur & cache (LECTURE SEULE, ADMIN) ──────────────

  /** Audit complet du moteur (versions, résolutions, santé, cache hit rate). */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/diagnostics')
  async getDiagnostics() {
    return this.diagnostics.getDiagnostics();
  }

  /**
   * LECTURE SEULE — taux EFFECTIF de chaque catégorie réelle (EXACT/PARENT/GLOBAL).
   * L'écran admin ne listait que les ~7 règles : le taux appliqué aux ~90 autres
   * catégories était invisible. Aucune écriture, aucun taux modifié.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/categories-resolution')
  async getCategoriesResolution() {
    return this.diagnostics.getCategoriesResolution();
  }

  /**
   * LECTURE SEULE — taux de commission vendeur applicable à une catégorie, pour AFFICHAGE
   * dans le formulaire de création de lot (résolveur EXACT→PARENT→GLOBAL, identique au
   * règlement). Accessible aux créateurs de lot (vendeur/huissier/superviseur/admin).
   * Acheteur = 0 (figé). Aucune écriture ; ne modifie aucun taux (gel commission respecté).
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.SELLER,
    UserRole.BAILIFF,
    UserRole.SUPERVISOR,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  @Get('commission-rate/:categoryId')
  async getCommissionRate(@Param('categoryId') categoryId: string) {
    return this.diagnostics.resolveCategoryRate(categoryId);
  }

  /**
   * LECTURE SEULE — taux de commission vendeur GLOBAL par défaut (sans catégorie),
   * pour AFFICHAGE dans le formulaire de création de VENTE (qui n'a pas de catégorie).
   * Reflète en direct la « Règle globale (défaut) » de l'admin. Buyer = 0 (figé).
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.SELLER,
    UserRole.BAILIFF,
    UserRole.SUPERVISOR,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  )
  @Get('commission-default')
  async getCommissionDefault() {
    return this.diagnostics.resolveCategoryRate(null);
  }

  /** Statistiques du cache mémoire (taille, hits, misses, invalidations, uptime, timings). */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/cache')
  async getCacheInfo() {
    return this.diagnostics.getCacheInfo();
  }

  /** Rapport de retrait du legacy mapping + verdict GO/NO-GO. */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('admin/legacy-report')
  async getLegacyReport() {
    return this.diagnostics.getLegacyMigrationReport();
  }

  /** Reconstruit entièrement le cache (vidage + warmup). */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/cache/rebuild')
  async rebuildCache() {
    return this.diagnostics.rebuildCache();
  }

  /** Vide le cache. */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/cache/clear')
  async clearCache() {
    return this.diagnostics.clearCache();
  }

  /** Recharge complètement le cache (warmup). */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('admin/cache/warmup')
  async warmupCache() {
    return this.diagnostics.warmupCache();
  }
}
