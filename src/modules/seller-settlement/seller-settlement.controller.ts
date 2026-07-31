/**
 * F0.3 — Endpoints « Mes règlements » (espace vendeur).
 * Lecture seule, gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED. Aucun recalcul.
 */
import {
  Controller,
  Get,
  Param,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { SellerSettlementService } from './seller-settlement.service';

@Controller('seller/settlements')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SELLER, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class SellerSettlementController {
  constructor(private readonly service: SellerSettlementService) {}

  /** Liste des états de règlement du vendeur connecté (« Mes règlements »). */
  @Get()
  async list(@Req() req: any) {
    const sellerId = req.user?.sub;
    const docs = await this.service.listForSeller(sellerId);
    return docs.map((d) => ({
      id: d.id,
      saleId: d.saleId,
      status: d.status,
      language: d.language,
      documentHash: d.documentHash,
      documentUrl: d.documentUrl,
      generatedAt: d.generatedAt,
      totals: (d.payload as any)?.totals ?? null,
    }));
  }

  /**
   * Aperçu de l'état de règlement d'une vente (construit depuis les settlements).
   * Gaté : si le moteur est OFF ou aucun settlement → { available: false }.
   */
  @Get(':saleId/preview')
  async preview(@Param('saleId') saleId: string, @Req() req: any) {
    const sellerId = req.user?.sub ?? null;
    // generatedAt déterministe pour l'aperçu : ancré sur l'instant de la requête.
    const built = await this.service.buildForSale(saleId, {
      sellerId,
      generatedAt: new Date().toISOString(),
    });
    if (!built) {
      return { available: false };
    }
    await this.service.recordAudit({
      event: 'viewed',
      saleId,
      sellerId,
      documentHash: built.documentHash,
      performedBy: sellerId,
      performedByRole: 'seller',
      source: 'preview',
    });
    return {
      available: true,
      statement: built.statement,
      settlementHash: built.settlementHash,
      documentHash: built.documentHash,
    };
  }
}
