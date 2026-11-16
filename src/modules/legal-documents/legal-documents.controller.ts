/**
 * LegalDocumentsController
 * (Sprint legal-documents 2026-05-26)
 *
 * Expose les endpoints READ-ONLY pour les procès-verbaux numériques.
 *
 * RÈGLES DE SÉCURITÉ :
 *  - AUCUN endpoint POST public — la génération est interne (fire-and-forget)
 *  - GET /legal-documents/verify/:token — @Public() (vérification QR code)
 *  - Tous les autres endpoints — JwtAuthGuard (global) + rôle requis
 *  - Global ThrottlerGuard (120 req/min) protège contre l'abus
 *
 * Endpoints :
 *  GET /legal-documents                → liste (bailiff→ses PV seulement / supervisor/admin/super_admin→tous)
 *  GET /legal-documents/:id            → détail (supervisor/admin/bailiff)
 *  GET /legal-documents/:id/download   → URL signée S3 (supervisor/admin/bailiff)
 *  GET /legal-documents/sale/:saleId   → PV d'une vente (supervisor/admin/bailiff)
 *  GET /legal-documents/chain/:saleId  → vérification hash chain (supervisor/admin)
 *  GET /legal-documents/verify/:token  → @Public() — vérification QR
 */
import {
  Controller,
  Get,
  Param,
  Query,
  Req,
  Res,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Public } from '../security/decorators/public.decorator';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { LegalDocumentService } from './services/legal-document.service';
import { QueryLegalDocumentDto } from './dto/query-legal-document.dto';
import { renderVerificationPage } from './legal-verification-page';

@Controller('legal-documents')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LegalDocumentsController {
  constructor(private readonly legalDocumentService: LegalDocumentService) {}

  /**
   * GET /legal-documents — liste paginée des procès-verbaux.
   * Superviseurs/admins → tous les PV.
   * Huissier (bailiff) → uniquement SES PV (filtre automatique generated_by = user.id).
   */
  @Get()
  @Roles(UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  async findAll(@Query() query: QueryLegalDocumentDto, @Req() req: any) {
    // RBAC self-filter : un huissier ne peut consulter que les PV qu'il a générés
    const role = String(req.user?.role || '').toLowerCase();
    if (role === UserRole.BAILIFF) {
      query.generatedBy = req.user?.sub || req.user?.id;
    }
    return this.legalDocumentService.findAll(query);
  }

  /**
   * GET /legal-documents/verify/:token — vérification publique via QR code.
   * @Public() — aucun token JWT requis.
   * Permet à toute personne (tribunal, huissier tiers, citoyen) de vérifier
   * l'authenticité d'un PV en scannant le QR code imprimé.
   *
   * Retourne une PAGE HTML de vérification officielle bilingue FR/AR (statut,
   * détails, intégrité cryptographique, aperçu/téléchargement du PDF). Ce rendu
   * était historiquement injecté par le patch runtime ECS ; il est désormais
   * porté dans la source (image auto-suffisante — voir legal-verification-page.ts).
   *
   * NOTE : déclaré AVANT les routes avec ParseUUIDPipe pour éviter qu'Express
   * n'essaie de parser "verify" comme un UUID.
   */
  @Get('verify/:token')
  @Public()
  @HttpCode(HttpStatus.OK)
  async verifyByToken(@Param('token') token: string, @Res() res: any) {
    const data = await this.legalDocumentService.verifyByToken(token);
    let pdfUrl: string | null = null;
    if (data.valid && data.document?.id) {
      try {
        const dl = await this.legalDocumentService.getDownloadUrl(
          data.document.id,
        );
        pdfUrl = dl?.url || null;
      } catch {
        /* PDF indisponible → page rendue sans aperçu */
      }
    }
    const html = renderVerificationPage(data, pdfUrl);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // CSP restrictive : aucun script exécuté, styles inline autorisés,
    // images/polices depuis self+data+https, iframe/object pour l'aperçu PDF S3.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'none'; style-src 'unsafe-inline'; img-src 'self' data: https:; frame-src *; object-src *; font-src 'self' data: https:; connect-src 'none';",
    );
    return res.send(html);
  }

  /**
   * GET /legal-documents/sale/:saleId — tous les PV d'une vente.
   * Accessible aux huissiers, superviseurs et administrateurs.
   */
  @Get('sale/:saleId')
  @Roles(UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  async findBySaleId(@Param('saleId', ParseUUIDPipe) saleId: string) {
    return this.legalDocumentService.findBySaleId(saleId);
  }

  /**
   * GET /legal-documents/chain/:saleId — vérification de la hash chain d'une vente.
   * Réservé aux superviseurs et administrateurs (audit de sécurité).
   */
  @Get('chain/:saleId')
  @Roles(UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  async verifyChain(@Param('saleId', ParseUUIDPipe) saleId: string) {
    return this.legalDocumentService.verifyChain(saleId);
  }

  /**
   * GET /legal-documents/:id/history — historique complet d'un PV.
   * Retourne le document, la chaîne de tous les PV de la même vente,
   * la vérification de la hash chain et un résumé d'audit.
   *
   * NOTE : déclaré AVANT /:id pour éviter le conflit de route Express.
   */
  @Get(':id/history')
  @Roles(UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  async getHistory(@Param('id', ParseUUIDPipe) id: string) {
    return this.legalDocumentService.getDocumentHistory(id);
  }

  /**
   * GET /legal-documents/:id — détail complet d'un procès-verbal.
   * Accessible aux huissiers, superviseurs et administrateurs.
   */
  @Get(':id')
  @Roles(UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  async findById(@Param('id', ParseUUIDPipe) id: string) {
    return this.legalDocumentService.findById(id);
  }

  /**
   * GET /legal-documents/:id/download — URL signée S3 pour téléchargement du PDF.
   * Accessible aux huissiers, superviseurs et administrateurs.
   * URL expire après 1 heure.
   */
  @Get(':id/download')
  @Roles(UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  async getDownloadUrl(@Param('id', ParseUUIDPipe) id: string) {
    return this.legalDocumentService.getDownloadUrl(id);
  }
}
