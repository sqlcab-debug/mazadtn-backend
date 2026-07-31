import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { AdminCreateTicketDto } from '../dto/create-ticket.dto';
import { ReplyDto } from '../dto/reply.dto';
import { UpdateStatusDto } from '../dto/update-status.dto';
import { AssignDto } from '../dto/assign.dto';
import { SupportPriority } from '../enums/support.enums';

/**
 * F1.3 — Endpoints support côté OPÉRATEUR (EXPLOITATION).
 *
 * Réservé admin / super_admin : file de tickets, détail + fil complet (notes
 * internes incluses), réponse, note interne, changement de statut, assignation,
 * et création POUR LE COMPTE d'un demandeur (canal manuel).
 */
@Controller('support/admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class SupportAdminController {
  constructor(private readonly support: SupportService) {}

  @Get('tickets/stats')
  stats() {
    return this.support.adminStats();
  }

  @Get('tickets')
  list(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('assignedTo') assignedTo?: string,
    @Query('q') q?: string,
  ) {
    return this.support.adminList({ status, priority, assignedTo, q }, this.actor(req));
  }

  @Post('tickets')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  createOnBehalf(@Body() dto: AdminCreateTicketDto, @Req() req: any) {
    return this.support.createOnBehalf(this.actor(req), dto);
  }

  @Get('tickets/:id')
  getOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.support.adminGetOne(id);
  }

  @Post('tickets/:id/reply')
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  reply(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplyDto,
    @Req() req: any,
  ) {
    return this.support.adminReply(id, this.actor(req), dto);
  }

  @Patch('tickets/:id/status')
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStatusDto,
    @Req() req: any,
  ) {
    return this.support.adminSetStatus(id, this.actor(req), dto);
  }

  @Patch('tickets/:id/assign')
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignDto,
    @Req() req: any,
  ) {
    return this.support.adminAssign(id, this.actor(req), dto);
  }

  /** Changement de priorité (RG-010). */
  @Patch('tickets/:id/priority')
  setPriority(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { priority: SupportPriority },
    @Req() req: any,
  ) {
    return this.support.setPriority(id, this.actor(req), body?.priority);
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
