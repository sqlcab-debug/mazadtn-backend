import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { LeadImportService } from './lead-import.service';
import { LeadImportDto } from './dto/lead-import.dto';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Controller('crm/admin/leads')
export class LeadImportController {
  constructor(private readonly service: LeadImportService) {}

  /** État de la fonctionnalité (pour afficher/masquer l'écran admin). */
  @Get('status')
  status() {
    return { enabled: this.service.isEnabled() };
  }

  /**
   * Importe des leads. `dryRun` par DÉFAUT true (simulation) : il faut
   * explicitement envoyer `dryRun:false` pour créer réellement les comptes.
   */
  @Post('import')
  async import(@Body() dto: LeadImportDto, @Req() req: any) {
    const actor = req?.user
      ? { id: req.user.id || req.user.sub, email: req.user.email }
      : null;
    return this.service.importLeads(dto, actor);
  }
}
