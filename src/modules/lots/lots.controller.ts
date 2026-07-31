import {
  BadRequestException,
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
import { Throttle } from '@nestjs/throttler';
import { LotsService } from './lots.service';
import { EmailService } from '../email/email.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { Public } from '../security/decorators/public.decorator';

// Destinataire des questions visiteurs sur un lot (identique à l'ancien mailto).
const LOT_QUESTION_RECIPIENT = 'contact@mazadtn.com';

@Controller('lots')
export class LotsController {
  constructor(
    private readonly lotsService: LotsService,
    private readonly emailService: EmailService,
  ) {}

  @Public()
  @Get()
  async findAll(@Query('saleId') saleId?: string) {
    return this.lotsService.findAll(saleId);
  }

  @Public()
  @Get('active')
  async findActive() {
    return this.lotsService.findActive();
  }

  @Public()
  @Get('finished')
  async findFinished() {
    return this.lotsService.findFinished();
  }

  // Résolution publique par UUID OU slug (URLs SEO /lot/<slug>).
  // Déclaré AVANT :id pour matcher /lots/by/<key> (2 segments) en priorité.
  @Public()
  @Get('by/:key')
  async findByKey(@Param('key') key: string) {
    return this.lotsService.findByIdOrSlug(key);
  }

  @Public()
  @Get(':id')
  async findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.lotsService.findOne(id);
  }

  /**
   * Question visiteur sur un lot — règle métier : envoyée par email à l'équipe.
   * Remplace l'ancien `mailto:` côté front (qui ouvrait le client/webmail de
   * l'utilisateur). Public + throttlé (anti-spam : 3 / minute / IP).
   */
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @Post(':id/question')
  async askQuestion(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { question?: string; email?: string; name?: string },
  ) {
    const question = String(body?.question || '').trim();
    if (!question) {
      throw new BadRequestException('La question est obligatoire.');
    }
    if (question.length > 2000) {
      throw new BadRequestException('Question trop longue (2000 caractères max).');
    }

    const lot = await this.lotsService.findOne(id).catch(() => null);
    const lotTitle = (lot as any)?.title || id;
    const lotRef = (lot as any)?.reference || id;
    const askerEmail = String(body?.email || '').trim().slice(0, 200);
    const askerName = String(body?.name || '').trim().slice(0, 120);

    // Échappement HTML minimal (la saisie est libre et publique).
    const esc = (s: string) =>
      String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const html =
      `<p>Nouvelle question sur le lot <strong>${esc(lotTitle)}</strong> ` +
      `(réf. ${esc(lotRef)}, id ${esc(id)}) :</p>` +
      `<blockquote style="border-left:3px solid #1476b0;padding-left:12px;color:#334">` +
      `${esc(question).replace(/\n/g, '<br>')}</blockquote>` +
      (askerEmail
        ? `<p>Demandeur : ${esc(askerName || '—')} &lt;${esc(askerEmail)}&gt;</p>`
        : `<p>Demandeur : visiteur non identifié.</p>`) +
      `<p><a href="https://www.mazadtn.com/lot/${esc(id)}">Voir le lot</a></p>`;

    const res = await this.emailService.send({
      to: LOT_QUESTION_RECIPIENT,
      subject: `Question sur le lot : ${lotTitle}`,
      html,
    });

    // On ne divulgue pas l'échec SMTP au visiteur ; on loggue côté serveur.
    if (!res?.success) {
      throw new BadRequestException(
        "Impossible d'envoyer la question pour le moment. Réessayez plus tard.",
      );
    }
    return { success: true };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Post()
  async create(@Body() body: any, @Req() req: any) {
    return this.lotsService.create(body, req.user);
  }

  /**
   * Workflow superviseur : valider un lot (pending → active).
   * Utilisé depuis l'écran "Révision superviseur" de l'espace Supervisor.
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Post(':id/approve')
  async approve(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { notes?: string } | undefined,
  ) {
    // On marque comme 'active' (statut publié). Si une logique métier
    // spécifique est nécessaire (vérifier que la vente parente est active),
    // elle est déjà appliquée dans LotsService.update().
    return this.lotsService.update(id, { status: 'active' });
  }

  /**
   * Workflow superviseur : rejeter un lot avec motif.
   * Le lot passe en status 'rejected', mais n'est pas supprimé (traçabilité).
   */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Post(':id/reject')
  async reject(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { reason?: string } | undefined,
  ) {
    return this.lotsService.update(id, { status: 'rejected' });
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Patch(':id')
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
  ) {
    return this.lotsService.update(id, body);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Patch(':id/status')
  async updateStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { status: string },
  ) {
    return this.lotsService.update(id, { status: body?.status });
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Patch(':id/featured')
  async updateFeatured(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { featured: boolean },
  ) {
    return this.lotsService.update(id, { featured: !!body?.featured });
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Post(':id/duplicate')
  async duplicate(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.lotsService.duplicate(id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Delete(':id')
  async remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.lotsService.remove(id);
  }
}
