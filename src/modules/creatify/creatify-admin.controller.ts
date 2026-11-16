import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { CreatifyService } from './creatify.service';
import { CreateCreatifyVideoDto } from './dto/create-video.dto';
import { PreviewScriptDto } from './dto/preview-script.dto';

/**
 * Console admin « Marketing → Vidéos IA ».
 * RBAC : ADMIN / SUPER_ADMIN / MODERATOR (marketing). JWT obligatoire (guard global + explicite).
 * La génération consomme des crédits → action explicite + throttle + anti double-clic (service).
 */
@Controller('admin/marketing/videos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR)
export class CreatifyAdminController {
  constructor(private readonly service: CreatifyService) {}

  /** Aperçu du script arabe — AUCUN crédit consommé. */
  @Post('preview')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  preview(@Body() dto: PreviewScriptDto) {
    return this.service.buildPreview(dto);
  }

  /** Crée un job vidéo (consomme des crédits) — action admin explicite. */
  @Post()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  create(@Body() dto: CreateCreatifyVideoDto, @Req() req: any) {
    const u = req?.user || {};
    return this.service.createVideo(dto, { id: u.id || u.sub, email: u.email });
  }

  @Get()
  list(@Query('status') status?: string, @Query('limit') limit?: string) {
    return this.service.list({ status, limit: limit ? parseInt(limit, 10) : undefined });
  }

  /** Résumé de configuration SANS secret (état enabled, policy…) — pour l'UI. */
  @Get('config/summary')
  configSummary() {
    return this.service.safeConfigSummary();
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.getOrThrow(id);
  }

  /** Rafraîchit l'état depuis Creatify (fallback si le webhook n'est pas arrivé). */
  @Post(':id/refresh')
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  refresh(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.refresh(id);
  }

  /** Archive l'enregistrement local (n'affecte pas Creatify). */
  @Delete(':id')
  archive(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any) {
    return this.service.archive(id, { email: req?.user?.email });
  }
}
