import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { LegalDocumentChecklistService } from './services/legal-document-checklist.service';

/**
 * ÉTAPE 3A — Administration du référentiel documentaire (backend uniquement).
 *
 * Mutations RÉSERVÉES à ADMIN / SUPER_ADMIN. Permet de créer / éditer / approuver / archiver
 * / versionner les exigences documentaires. Une exigence n'est EFFECTIVE que si approved+active.
 * La création est TOUJOURS en brouillon inactif (jamais approved d'emblée).
 *
 * Aucune interface admin n'est déployée dans cette étape : ces endpoints existent et sont testés,
 * mais l'activation d'un référentiel de production reste une décision métier explicite (STOP GATE).
 */
@Controller('admin/legal-document-requirements')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class LegalDocumentRequirementsController {
  constructor(private readonly checklist: LegalDocumentChecklistService) {}

  /** Liste complète du référentiel (draft + approved + archived). */
  @Get()
  async list(@Query('all') all: string, @Req() req: any) {
    return this.checklist.listRequirements(req.user, { all: String(all ?? 'true') !== 'false' });
  }

  /** Crée une exigence (brouillon inactif). */
  @Post()
  async create(@Body() body: any, @Req() req: any) {
    return this.checklist.createRequirement(body || {}, req.user);
  }

  /** Met à jour une exigence en brouillon. */
  @Patch(':id')
  async update(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: any, @Req() req: any) {
    return this.checklist.updateRequirement(id, body || {}, req.user);
  }

  /** Approuve (draft → approved + active). */
  @Post(':id/approve')
  async approve(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: any, @Req() req: any) {
    return this.checklist.approveRequirement(id, body || {}, req.user);
  }

  /** Archive (→ archived, inactive). */
  @Post(':id/archive')
  async archive(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any) {
    return this.checklist.archiveRequirement(id, req.user);
  }
}
