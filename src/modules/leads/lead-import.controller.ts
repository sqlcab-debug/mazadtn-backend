import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { LeadImportService } from './lead-import.service';
import { ActivationReminderService } from './activation-reminder.service';
import { LeadImportDto } from './dto/lead-import.dto';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Controller('crm/admin/leads')
export class LeadImportController {
  constructor(
    private readonly service: LeadImportService,
    private readonly activationReminder: ActivationReminderService,
  ) {}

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

  /**
   * Relance d'activation des comptes non activés (pending_email). Plafond 3 par
   * prospect, min 5 j entre deux envois. `dryRun:true` → compte seulement.
   * (Un cron l'exécute aussi automatiquement chaque samedi 18:00 Afrique/Tunis.)
   */
  @Post('resend-activation')
  async resendActivation(@Body() body: any) {
    const dryRun = body?.dryRun === true;
    if (dryRun) return this.activationReminder.run({ dryRun: true });
    // Envoi réel : lancé en arrière-plan (peut prendre du temps sur un gros lot) ;
    // on renvoie tout de suite le nombre d'éligibles.
    const preview = await this.activationReminder.run({ dryRun: true });
    this.activationReminder.run({ dryRun: false }).catch(() => {});
    return { started: true, eligible: preview.eligible };
  }
}
