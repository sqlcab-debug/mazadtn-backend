import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Throttle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../../security/decorators/roles.decorator';
import { RolesGuard } from '../../security/guards/roles.guard';
import { SupportTicket } from '../entities/support-ticket.entity';
import { SupportService, SupportActor } from '../support.service';
import { SupportVisibilityService } from '../support-visibility.service';
import { SupportAttachmentsService } from '../support-attachments.service';
import { SupportContextService } from '../support-context.service';

/**
 * F1.4 Premium — endpoints additifs : pièces jointes (S3), contexte métier (lecture
 * seule), réponse officielle huissier. Visibilité RG-020 vérifiée pour chaque accès.
 */
@Controller('support')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SupportPremiumController {
  constructor(
    @InjectRepository(SupportTicket)
    private readonly ticketsRepo: Repository<SupportTicket>,
    private readonly support: SupportService,
    private readonly visibility: SupportVisibilityService,
    private readonly attachments: SupportAttachmentsService,
    private readonly context: SupportContextService,
  ) {}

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

  private async loadVisibleTicket(actor: SupportActor, id: string): Promise<SupportTicket> {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    if (!(await this.visibility.canView(actor, ticket))) throw new ForbiddenException('Accès non autorisé.');
    return ticket;
  }

  // ── EVOL 1 : pièces jointes ──
  @Post('tickets/:id/attachments')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async upload(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: any, @Req() req: any) {
    const actor = this.actor(req);
    await this.loadVisibleTicket(actor, id);
    return this.attachments.upload({ ticketId: id, file, actor: { sub: actor.sub, role: actor.role } });
  }

  @Get('tickets/:id/attachments')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async list(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    await this.loadVisibleTicket(this.actor(req), id);
    return this.attachments.listForTicket(id);
  }

  @Get('attachments/:id/download')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async download(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    const actor = this.actor(req);
    const att = await this.attachments.findById(id);
    await this.loadVisibleTicket(actor, att.ticketId); // visibilité via le ticket
    const url = await this.attachments.signedDownloadUrl(att);
    return { url, filename: att.originalFilename }; // URL signée S3 (5 min) — récupérée via client authentifié
  }

  // ── EVOL 3 : contexte métier (lecture seule) ──
  @Get('tickets/:id/context')
  @Roles(UserRole.SELLER, UserRole.BAILIFF, UserRole.SUPERVISOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getContext(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    const ticket = await this.loadVisibleTicket(this.actor(req), id);
    return this.context.getContext(ticket);
  }

  // ── EVOL 2 : réponse officielle huissier ──
  @Post('tickets/:id/official-reply')
  @Roles(UserRole.BAILIFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  officialReply(@Param('id', ParseUUIDPipe) id: string, @Body() body: { body: string }, @Req() req: any) {
    return this.support.officialBailiffReply(this.actor(req), id, body?.body || '');
  }
}
