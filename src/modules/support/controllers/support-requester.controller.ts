import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../../security/decorators/roles.decorator';
import { RolesGuard } from '../../security/guards/roles.guard';
import { SupportService, SupportActor } from '../support.service';
import { CreateTicketDto } from '../dto/create-ticket.dto';
import { ReplyDto } from '../dto/reply.dto';
import { AssignTicketDto } from '../dto/assign-ticket.dto';

/**
 * F1.3 multi-espaces — Endpoints support côté ESPACES (vendeur / huissier / superviseur).
 *
 * Chaque acteur ouvre/suit ses tickets et ceux de son périmètre (RG-020). Visibilité
 * appliquée côté service (403 sinon). Les non-admin ne voient jamais les notes internes.
 */
@Controller('support')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SupportRequesterController {
  constructor(private readonly support: SupportService) {}

  @Post('tickets')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  create(@Body() dto: CreateTicketDto, @Req() req: any) {
    return this.support.createAsRequester(this.actor(req), dto);
  }

  /** Tickets créés par moi (compat Incrément 1). */
  @Get('tickets/mine')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR)
  listMine(@Req() req: any) {
    return this.support.listMine(this.actor(req).sub);
  }

  /** Tickets VISIBLES (créateur + assigné + périmètre vente — RG-020). */
  @Get('tickets/visible')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  listVisible(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('q') q?: string,
  ) {
    return this.support.listVisible(this.actor(req), { status, priority, q });
  }

  @Get('tickets/mine/:id')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR)
  getMine(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.support.getMine(this.actor(req).sub, id);
  }

  /** Détail d'un ticket visible (403 si hors périmètre). */
  @Get('tickets/:id')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  getOne(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.support.getVisible(this.actor(req), id);
  }

  @Post('tickets/:id/reply')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  reply(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplyDto, @Req() req: any) {
    return this.support.replyVisible(this.actor(req), id, dto);
  }

  /** Demande de document (huissier/superviseur — RG-012). */
  @Post('tickets/:id/request-document')
  @Roles(UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  requestDocument(@Param('id', ParseUUIDPipe) id: string, @Body() body: { note?: string }, @Req() req: any) {
    return this.support.requestAction(this.actor(req), id, 'document', body?.note);
  }

  /** Demande de correction vendeur (huissier/superviseur — RG-011/012). */
  @Post('tickets/:id/request-correction')
  @Roles(UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  requestCorrection(@Param('id', ParseUUIDPipe) id: string, @Body() body: { note?: string }, @Req() req: any) {
    return this.support.requestAction(this.actor(req), id, 'correction', body?.note);
  }

  /** Escalade admin (superviseur — RG-011). */
  @Post('tickets/:id/escalate')
  @Roles(UserRole.SUPERVISOR, UserRole.BAILIFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  escalate(@Param('id', ParseUUIDPipe) id: string, @Body() body: { note?: string }, @Req() req: any) {
    return this.support.escalate(this.actor(req), id, body?.note);
  }

  /** Réponse sur un ticket créé par moi (compat Incrément 1). */
  @Post('tickets/mine/:id/reply')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  replyMine(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplyDto, @Req() req: any) {
    const actor = this.actor(req);
    return this.support.replyAsRequester(actor.sub, id, actor, dto);
  }

  // ───────────────────────── Support-Assign ─────────────────────────
  /** Assigne un ticket (matrice de rôles appliquée côté service). */
  @Post('tickets/:id/assign')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  assignTicket(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignTicketDto, @Req() req: any) {
    return this.support.assignTicket(id, this.actor(req), dto);
  }

  /** Réassigne un ticket (même matrice ; l'action « réassigné » est dérivée de l'état). */
  @Post('tickets/:id/reassign')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  reassignTicket(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignTicketDto, @Req() req: any) {
    return this.support.assignTicket(id, this.actor(req), dto);
  }

  /** Historique d'assignation du ticket. */
  @Get('tickets/:id/assignments')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  listAssignments(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.support.listAssignments(id, this.actor(req));
  }

  /** Opérateurs assignables pour un rôle cible (alimente le menu déroulant). */
  @Get('assignable-users')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  assignableUsers(@Query('role') role: string, @Req() req: any) {
    return this.support.assignableUsers(this.actor(req), role);
  }

  private actor(req: any): SupportActor {
    const u = req.user || {};
    return {
      sub: u.sub || u.id,
      role: String(u.role || '').toLowerCase(),
      email: u.email,
      fullName: u.full_name || u.fullName,
      ip: req.ip || req.headers?.['x-forwarded-for'] || null,
      userAgent: req.headers?.['user-agent'] || null,
    };
  }
}
