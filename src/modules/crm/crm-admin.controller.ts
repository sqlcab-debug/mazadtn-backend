import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { CrmEnabledGuard } from './guards/crm-enabled.guard';
import { CrmService, CrmActor } from './crm.service';
import { CrmBrevoService } from './services/crm-brevo.service';
import { BrevoConfigDto } from './dto/brevo-config.dto';
import { AddNoteDto, UpdateNoteDto } from './dto/add-note.dto';
import { BlacklistDto } from './dto/blacklist.dto';
import { CreateProfileDto } from './dto/create-profile.dto';
import { ListClientsQueryDto } from './dto/list-clients.query.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { CreateRelanceDto, UpdateRelanceDto, ListRelancesQueryDto } from './dto/relance.dto';

/**
 * CRM Admin MVP — endpoints réservés ADMIN / SUPER_ADMIN.
 * Gardes : JwtAuthGuard (global) + RolesGuard + CrmEnabledGuard (404 si OFF).
 * Préfixe global /api → /api/admin/crm/...
 */
@Controller('admin/crm')
@UseGuards(JwtAuthGuard, RolesGuard, CrmEnabledGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class CrmAdminController {
  constructor(
    private readonly crm: CrmService,
    private readonly brevo: CrmBrevoService,
  ) {}

  // ── Dashboard ──
  @Get('dashboard')
  dashboard() {
    return this.crm.dashboard();
  }

  // ── Synchronisation Brevo (email marketing) ──
  @Get('brevo/status')
  brevoStatus() {
    return this.brevo.status();
  }

  @Post('brevo/config')
  brevoConfig(@Body() dto: BrevoConfigDto) {
    return this.brevo.setApiKey(dto.apiKey);
  }

  @Post('brevo/sync')
  brevoSync(@Req() req: any) {
    return this.brevo.syncCrm(this.actor(req));
  }

  // ── Clients (vendeurs / acheteurs) ──
  @Get('clients')
  list(@Query() query: ListClientsQueryDto) {
    return this.crm.listClients(query);
  }

  @Post('clients')
  create(@Body() dto: CreateProfileDto, @Req() req: any) {
    return this.crm.createOrSyncProfile(dto.userId, this.actor(req));
  }

  @Post('sync')
  syncAll(@Req() req: any) {
    return this.crm.syncAll(this.actor(req));
  }

  @Get('clients/:id')
  getOne(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.crm.getOne(id, this.actor(req));
  }

  @Patch('clients/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProfileDto, @Req() req: any) {
    return this.crm.updateProfile(id, dto, this.actor(req));
  }

  @Post('clients/:id/blacklist')
  blacklist(@Param('id', ParseUUIDPipe) id: string, @Body() dto: BlacklistDto, @Req() req: any) {
    return this.crm.blacklist(id, dto, this.actor(req));
  }

  @Post('clients/:id/unblacklist')
  unblacklist(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.crm.unblacklist(id, this.actor(req));
  }

  // ── Notes ──
  @Get('clients/:id/notes')
  listNotes(@Param('id', ParseUUIDPipe) id: string) {
    return this.crm.listNotes(id);
  }

  @Post('clients/:id/note')
  addNote(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddNoteDto, @Req() req: any) {
    return this.crm.addNote(id, dto, this.actor(req));
  }

  @Patch('notes/:noteId')
  updateNote(@Param('noteId', ParseUUIDPipe) noteId: string, @Body() dto: UpdateNoteDto, @Req() req: any) {
    return this.crm.updateNote(noteId, dto, this.actor(req));
  }

  @Delete('notes/:noteId')
  deleteNote(@Param('noteId', ParseUUIDPipe) noteId: string, @Req() req: any) {
    return this.crm.deleteNote(noteId, this.actor(req));
  }

  // ── Relances ──
  @Get('relances')
  listRelances(@Query() query: ListRelancesQueryDto) {
    return this.crm.listRelances(query);
  }

  @Post('relances')
  createRelance(@Body() dto: CreateRelanceDto, @Req() req: any) {
    return this.crm.createRelance(dto, this.actor(req));
  }

  @Patch('relances/:id')
  updateRelance(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRelanceDto, @Req() req: any) {
    return this.crm.updateRelance(id, dto, this.actor(req));
  }

  @Delete('relances/:id')
  deleteRelance(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.crm.deleteRelance(id, this.actor(req));
  }

  // ── helper acteur (audit) ──
  private actor(req: any): CrmActor {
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
