import { Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { LegalService } from './legal.service';
import { LegalDocumentChecklistService } from './services/legal-document-checklist.service';

/**
 * Bailiff-Sales-Lots — endpoints huissier « Mes ventes et lots ».
 * - GET /bailiff/sales-with-lots : LECTURE SEULE (gated BAILIFF_SALES_LOTS_VALIDATION_ENABLED).
 * - POST /bailiff/lots/:lotId/validate|reject : décision PAR LOT (AVIS, NON destructif) —
 *   enregistre la décision + audit, N'affecte NI le statut du lot NI celui de la vente
 *   (aucune publication ; la publication reste au niveau vente via le superviseur).
 *   MFA + scoping (huissier assigné à la vente) appliqués côté service.
 * - GET /bailiff/lots/decisions?saleId=… : décisions par lot d'une vente (badges UI).
 * 100 % ADDITIF. Les actions valider/refuser VENTE restent /legal/sales/:id/resubmit|reject-by-bailiff.
 */
@Controller('bailiff')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.BAILIFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class BailiffSalesController {
  constructor(
    private readonly legal: LegalService,
    private readonly checklist: LegalDocumentChecklistService,
  ) {}

  private get enabled(): boolean {
    return String(process.env.BAILIFF_SALES_LOTS_VALIDATION_ENABLED ?? 'true').toLowerCase() !== 'false';
  }

  @Get('sales-with-lots')
  async salesWithLots(@Req() req: any) {
    if (!this.enabled) throw new NotFoundException();
    const userId = req.user?.sub || req.user?.id;
    return this.legal.bailiffSalesWithLots(userId);
  }

  /** Révisions DÉCIDÉES par l'huissier (validées/refusées) → onglets Validés/Refusés. Lecture seule. */
  @Get('me/decided-reviews')
  async decidedReviews(@Req() req: any) {
    const userId = req.user?.sub || req.user?.id;
    return this.legal.listBailiffDecidedReviews(userId);
  }

  /** Décisions par lot d'une vente (pour afficher les badges validé/refusé). */
  @Get('lots/decisions')
  async lotDecisions(@Query('saleId') saleId: string) {
    if (!saleId) return [];
    return this.legal.getLotDecisions(saleId);
  }

  /** Valider un lot (avis huissier, non destructif). MFA requise. */
  @Post('lots/:lotId/validate')
  @UseGuards(MfaEnforcementGuard)
  async validateLot(@Param('lotId') lotId: string, @Req() req: any) {
    return this.legal.recordLotDecision({ lotId, decision: 'validated', actor: req.user });
  }

  /** Refuser un lot (avis huissier + motif, non destructif). MFA requise. */
  @Post('lots/:lotId/reject')
  @UseGuards(MfaEnforcementGuard)
  async rejectLot(@Param('lotId') lotId: string, @Body() body: { reason?: string }, @Req() req: any) {
    return this.legal.recordLotDecision({ lotId, decision: 'rejected', reason: body?.reason, actor: req.user });
  }

  // ─────────────── ÉTAPE 3A — Checklist documentaire (gated flags OFF) ───────────────
  // Le service renvoie une réponse neutre (enabled:false) si BAILIFF_DOCUMENT_CHECKLIST_ENABLED
  // est OFF → aucun impact tant que non activé. 100 % additif, lecture + revue (non destructif).

  /** Checklist documentaire d'un dossier (exigences effectives + état par vente). Lecture seule. */
  @Get('sales/:saleId/legal-documents')
  async getChecklist(@Param('saleId', new ParseUUIDPipe()) saleId: string, @Req() req: any) {
    return this.checklist.getChecklist(saleId, req.user);
  }

  /** Historique documentaire du dossier. Lecture seule. */
  @Get('sales/:saleId/legal-documents/history')
  async checklistHistory(@Param('saleId', new ParseUUIDPipe()) saleId: string, @Req() req: any) {
    return this.checklist.getHistory(saleId, req.user);
  }

  /** Actualise/initialise la checklist (idempotent, crée les lignes manquantes). */
  @Post('sales/:saleId/legal-documents/refresh')
  async refreshChecklist(@Param('saleId', new ParseUUIDPipe()) saleId: string, @Req() req: any) {
    return this.checklist.ensureSaleLegalChecklist(saleId, req.user);
  }

  /** Revue d'un élément : valider / rejeter / demander correction / non applicable. MFA requise. */
  @Patch('sales/:saleId/legal-documents/:itemId/review')
  @UseGuards(MfaEnforcementGuard)
  async reviewChecklistItem(
    @Param('saleId', new ParseUUIDPipe()) saleId: string,
    @Param('itemId', new ParseUUIDPipe()) itemId: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    return this.checklist.reviewItem(saleId, itemId, body || {}, req.user);
  }

  /** Référentiel documentaire : huissier → exigences effectives ; admin → tout via ?all=true. */
  @Get('legal-document-requirements')
  async listRequirements(@Query('all') all: string, @Req() req: any) {
    return this.checklist.listRequirements(req.user, { all: String(all) === 'true' });
  }
}
