import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { SalesService } from './sales.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { Public } from '../security/decorators/public.decorator';
import { CreateSaleDto, UpdateSaleDto } from './dto/update-sale.dto';

@Controller('sales')
export class SalesController {
  constructor(
    private readonly salesService: SalesService,
    private readonly jwt: JwtService,
  ) {}

  /**
   * Décode (best-effort) un JWT porteur présent sur une route @Public, sans
   * bloquer les appels anonymes. Sert au scoping superviseur du détail de vente.
   */
  private optionalActor(req: any): any | null {
    try {
      const m = String(req?.headers?.authorization || '').match(/^Bearer\s+(.+)$/i);
      if (!m) return null;
      const p: any = this.jwt.verify(m[1]);
      return { id: p?.sub || p?.id, sub: p?.sub || p?.id, role: p?.role, email: p?.email };
    } catch {
      return null;
    }
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Get('admin/list')
  async findAllForAdmin(@Req() req: any) {
    return this.salesService.findAll(req.user);
  }

  @Public()
  @Get()
  async findAll() {
    return this.salesService.findAll();
  }

  @Public()
  @Get(':id')
  async findOne(@Param('id') id: string, @Req() req: any) {
    return this.salesService.findOne(id, this.optionalActor(req));
  }

  /**
   * Résolution publique par UUID OU slug — utilisé par la page publique de vente
   * `/vente/:key` (SEO). Deux segments (`by/:key`) → pas de collision avec `:id`.
   */
  @Public()
  @Get('by/:key')
  async findByKey(@Param('key') key: string, @Req() req: any) {
    return this.salesService.findByIdOrSlug(key, this.optionalActor(req));
  }

  /**
   * QW6 : DTO strict CreateSaleDto remplace @Body() body: any.
   * forbidNonWhitelisted (ValidationPipe global) refuse tout champ non listé
   * — bloque mass assignment de created_by, assigned_bailiff_id, etc.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Post()
  async create(@Body() body: CreateSaleDto, @Req() req: any) {
    return this.salesService.create(body, req.user);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Patch(':id/activate')
  async activate(@Param('id') id: string, @Req() req: any) {
    return this.salesService.activate(id, req.user);
  }

  /**
   * KYC par vente (RG-kyc-encherir) : règle si les enchères de cette vente
   * exigent une pièce d'identité validée. Champ OPÉRATIONNEL (pas un champ de
   * contenu soumis à l'immuabilité légale) → autorisé même sur vente publiée/active.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id/kyc-mode')
  async setKycMode(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { mode: string },
  ) {
    return this.salesService.setKycMode(id, body?.mode);
  }

  /**
   * QW1 (sprint hardening 2026-05-22) : retiré BAILIFF du @Roles.
   * Un huissier ne peut PAS publier directement — il doit passer par
   * /legal/sales/:id/supervisor-publish (workflow legal_review).
   * Le shortcut /sales/:id/publish reste réservé aux admins/superviseurs
   * pour les ventes Flow A SANS révision juridique (cas légacy).
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @Patch(':id/publish')
  async supervisorPublish(
    @Param('id') id: string,
    @Body() body: { startsAt?: string; endsAt?: string },
  ) {
    return this.salesService.supervisorPublish(id, body);
  }

  /**
   * GET /sales/:id/audit-trail — historique des actions sur une vente.
   * Lit activity_logs filtrée par entity_type='sale' AND entity_id=:id.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  @Get(':id/audit-trail')
  async auditTrail(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.salesService.getAuditTrail(id);
  }

  /**
   * QW1-FIX (2026-05-25): BAILIFF ajouté sur upcoming.
   * L'huissier peut marquer sa propre vente comme "prête pour validation"
   * (status UPCOMING) — ce qui la rend visible au superviseur pour qu'il
   * initie le workflow legal_review. Il ne publie pas directement.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Patch(':id/upcoming')
  async setUpcoming(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any) {
    return this.salesService.setUpcoming(id, req.user);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @Patch(':id/return-to-seller')
  async returnToSeller(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: any,
    @Body() body: any,
  ) {
    return this.salesService.returnToSeller(id, req.user, body?.reason);
  }

  /**
   * PATCH /sales/:id/reopen — Rouvre une vente ANNULÉE pour correction
   * (réversible → 'preparation'). Seule transition autorisée depuis 'cancelled'.
   * Accessible admin / super_admin / superviseur / huissier.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Patch(':id/reopen')
  async reopen(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any) {
    return this.salesService.reopen(id, req.user);
  }

  /**
   * QW6 : DTO strict UpdateSaleDto remplace @Body() body: any.
   * Le champ `status` est volontairement absent du DTO — un PATCH /sales/:id
   * ne peut JAMAIS changer le statut, qui transite uniquement par les
   * endpoints spécialisés (/upcoming, /activate, /publish, /return-to-seller,
   * legal/*).
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: UpdateSaleDto, @Req() req: any) {
    return this.salesService.update(id, body, req?.user);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Post(':id/duplicate')
  async duplicate(@Param('id') id: string) {
    return this.salesService.duplicate(id);
  }

  /**
   * POST /sales/:id/assign-responsible — assigne un RESPONSABLE à la vente
   * (sales.created_by), corrige l'anomalie d'audit R-A7 « vente sans responsable ».
   * Endpoint DÉDIÉ car PATCH /sales bloque created_by (anti mass-assignment).
   * Sans userId dans le body → assigne l'utilisateur courant (« m'assigner »).
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @Post(':id/assign-responsible')
  async assignResponsible(
    @Param('id') id: string,
    @Req() req: any,
    @Body() body?: { userId?: string },
  ) {
    const targetUserId = body?.userId || req?.user?.sub;
    const role = req?.user?.role ? String(req.user.role).toLowerCase() : null;
    return this.salesService.assignResponsible(id, targetUserId, role);
  }

  /**
   * DELETE /sales/:id — PHASE 3E : soft delete uniquement (jamais hard delete).
   * Le body peut contenir un motif (reason) pour traçabilité juridique.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @Req() req: any,
    @Body() body?: { reason?: string },
  ) {
    return this.salesService.remove(id, req?.user, body?.reason);
  }
}
