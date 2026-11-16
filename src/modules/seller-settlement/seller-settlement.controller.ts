/**
 * F0.3 — Endpoints « Mes règlements » (espace vendeur).
 * Lecture seule, gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED. Aucun recalcul.
 */
import {
  Controller,
  Get,
  Param,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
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
   * Ventes du vendeur ayant un règlement LOCKED (décomptes de versement disponibles).
   * Un item = une vente téléchargeable en PDF via `/seller/settlements/:saleId/pdf`.
   */
  @Get('sales')
  async sales(@Req() req: any) {
    return this.service.listSellerSales(req.user?.sub);
  }

  /** PDF du décompte de versement d'une vente (net = adjugé − commission − TVA − huissier). */
  @Get(':saleId/pdf')
  async pdf(@Param('saleId') saleId: string, @Req() req: any, @Res() res: Response) {
    const out = await this.service.buildSellerDecomptePdf(saleId, req.user?.sub);
    if (!out) {
      res.status(404).json({ available: false, message: 'Aucun décompte pour cette vente.' });
      return;
    }
    await this.service.recordAudit({
      event: 'viewed',
      saleId,
      sellerId: req.user?.sub ?? null,
      performedBy: req.user?.sub ?? null,
      performedByRole: 'seller',
      source: 'decompte-pdf',
    });
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${out.filename}"`,
      'Content-Length': String(out.buffer.length),
    });
    res.end(out.buffer);
  }

  /**
   * Aperçu de l'état de règlement d'une vente (construit depuis les settlements).
   * Gaté : si le moteur est OFF ou aucun settlement → { available: false }.
   */
  @Get(':saleId/preview')
  async preview(@Param('saleId') saleId: string, @Req() req: any) {
    const sellerId = req.user?.sub ?? null;
    // F-AUTHZ-SETTLE (audit sécurité 2026-11-16) : on transmet identité + rôle pour
    // scoper l'aperçu aux lots du vendeur appelant (anti-IDOR inter-vendeurs).
    // generatedAt déterministe pour l'aperçu : ancré sur l'instant de la requête.
    const built = await this.service.buildForSale(saleId, {
      sellerId,
      userId: sellerId,
      role: req.user?.role ?? null,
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
