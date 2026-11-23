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
import * as crypto from 'crypto';
import { LotsService } from './lots.service';
import { EmailService } from '../email/email.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { Public } from '../security/decorators/public.decorator';
import {
  serializeLotForViewer,
  serializeLotsForViewer,
} from './serializers/public-lot.serializer';

// Destinataire des questions visiteurs sur un lot (identique à l'ancien mailto).
const LOT_QUESTION_RECIPIENT = 'contact@mazadtn.com';

@Controller('lots')
export class LotsController {
  constructor(
    private readonly lotsService: LotsService,
    private readonly emailService: EmailService,
  ) {}

  // Endpoints de LECTURE publics : accessibles à tous (@Public), mais si un token
  // valide est présent (admin/superviseur/huissier), on renvoie le lot COMPLET.
  // Sinon (anonyme/acheteur) → `serialize*ForViewer` retire les champs confidentiels
  // (prix de réserve) AVANT sérialisation HTTP. Voir public-lot.serializer.
  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Get()
  async findAll(
    @Query('saleId') saleId: string | undefined,
    @Query('status') status: string | undefined,
    @Req() req: any,
  ) {
    // `status` (ex. ?status=active) filtre la liste par statut de lot ; sans lui,
    // tous les statuts sont renvoyés. Les lots soft-deleted sont TOUJOURS exclus
    // (cf. LotsService.findAll).
    return serializeLotsForViewer(
      await this.lotsService.findAll(saleId, status),
      req?.user,
    );
  }

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Get('active')
  async findActive(@Req() req: any) {
    return serializeLotsForViewer(await this.lotsService.findActive(), req?.user);
  }

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Get('finished')
  async findFinished(@Req() req: any) {
    return serializeLotsForViewer(await this.lotsService.findFinished(), req?.user);
  }

  // Page « Résultat des ventes » — lots vendus/véhicules invendus visibles 1 AN
  // (vs 90 j pour /active). Même sérialisation/visibilité publique.
  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Get('results')
  async findResults(@Req() req: any) {
    return serializeLotsForViewer(await this.lotsService.findResults(), req?.user);
  }

  // ADMIN uniquement — adjudications des lots vendus (onglets « Lots vendus par
  // vendeur » / « Adjudicataires par lot » de la page « Enchères terminées »).
  // Contient des données acheteur (nom/prénom du gagnant) ⇒ JWT + rôle ADMIN requis,
  // champs acheteur limités au strict nécessaire. Déclaré AVANT `@Get(':id')` pour
  // que le segment statique `sold-adjudications` ne soit pas capté par la route :id.
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('sold-adjudications')
  async soldAdjudications(
    @Query('mode') mode?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('search') search?: string,
    @Query('sellerId') sellerId?: string,
    @Query('winner') winner?: string,
  ) {
    return this.lotsService.findSoldAdjudications({
      mode,
      page,
      pageSize,
      search,
      sellerId,
      winner,
    });
  }

  // Résolution publique par UUID OU slug (URLs SEO /lot/<slug>).
  // Déclaré AVANT :id pour matcher /lots/by/<key> (2 segments) en priorité.
  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Get('by/:key')
  async findByKey(@Param('key') key: string, @Req() req: any) {
    // Clé VISITEUR pour un comptage de vues DISTINCT : utilisateur connecté si présent,
    // sinon empreinte anonyme = hash(IP + User-Agent). Un rafraîchissement du même
    // visiteur ne recompte pas (dédup côté service via lot_views).
    const fwd = req?.headers?.['x-forwarded-for'];
    const ip = String((Array.isArray(fwd) ? fwd[0] : fwd) || req?.ip || '')
      .split(',')[0]
      .trim();
    const ua = String(req?.headers?.['user-agent'] || '');
    const uid = req?.user?.sub || req?.user?.id || null;
    const viewerKey = uid
      ? `u:${uid}`
      : `a:${crypto.createHash('sha256').update(`${ip}|${ua}`).digest('hex').slice(0, 40)}`;
    return serializeLotForViewer(await this.lotsService.findByIdOrSlug(key, viewerKey), req?.user);
  }

  // Q&R lot — journal admin. DÉCLARÉ AVANT `@Get(':id')` : sinon la route statique
  // « questions » serait captée par le param `:id` (ParseUUIDPipe → 400).
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @Get('questions')
  async listQuestions(@Query('status') status: string | undefined, @Req() req: any) {
    // Admin → toutes ; superviseur → uniquement les questions de SON périmètre.
    return this.lotsService.listQuestionsForViewer(req?.user, status);
  }

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id')
  async findOne(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any) {
    return serializeLotForViewer(await this.lotsService.findOne(id), req?.user);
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

    // Destinataire = SUPERVISEUR(s) de la vente (lot → vendeur → supervisor_sellers,
    // + créateur de vente s'il est superviseur). Repli sur l'équipe (contact@) si aucun
    // superviseur rattaché. On n'expose JAMAIS l'e-mail perso du vendeur.
    const supEmails = await this.lotsService
      .getSupervisorEmailsForLot(id)
      .catch(() => [] as string[]);
    const recipients = supEmails.length ? supEmails : [LOT_QUESTION_RECIPIENT];

    const res = await this.emailService
      .send({
        to: recipients,
        subject: `Question sur le lot : ${lotTitle}`,
        html,
      })
      .catch(() => ({ success: false }));

    // Journalisation SYSTÉMATIQUE : la question est enregistrée en base même si
    // l'e-mail échoue → rien n'est perdu, suivi + réponse tracés côté admin.
    const savedId = await this.lotsService.logQuestion({
      lotId: id,
      lotTitle,
      lotReference: lotRef,
      question,
      askerName: askerName || null,
      askerEmail: askerEmail || null,
      recipients,
      emailSent: !!(res as any)?.success,
    });

    // Échec seulement si la question n'a été NI envoyée NI enregistrée.
    if (!(res as any)?.success && !savedId) {
      throw new BadRequestException(
        "Impossible d'envoyer la question pour le moment. Réessayez plus tard.",
      );
    }
    return { success: true };
  }

  /**
   * PUBLIC — questions RÉPONDUES d'un lot, affichées sous le lot (zone Q&R).
   * Aucune donnée personnelle : uniquement question + réponse + date.
   */
  @Public()
  @Get(':id/questions/public')
  async publicLotQuestions(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.lotsService.listAnsweredQuestionsForLot(id);
  }

  /* ─────────── Q&R lot : console admin (journal + suivi des réponses) ───────────
   * NB : `GET /lots/questions` est déclaré plus HAUT (avant `@Get(':id')`) pour ne
   * pas être capté par ParseUUIDPipe. Réponse + statut ci-dessous. Admin/superviseur. */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @Post('questions/:qid/answer')
  async answerQuestion(
    @Param('qid', new ParseUUIDPipe()) qid: string,
    @Body() body: { answer?: string; notifyAsker?: boolean },
    @Req() req: any,
  ) {
    const answer = String(body?.answer || '').trim();
    if (!answer) throw new BadRequestException('La réponse est obligatoire.');
    if (answer.length > 5000)
      throw new BadRequestException('Réponse trop longue (5000 caractères max).');

    const q = await this.lotsService.getQuestion(qid);
    if (!q) throw new BadRequestException('Question introuvable.');

    const u = req?.user || {};
    const answeredById = u.id || u.sub || null;
    const answeredByName =
      String(
        u.fullName ||
          [u.firstName, u.lastName].filter(Boolean).join(' ').trim() ||
          u.email ||
          '',
      ).slice(0, 160) || null;

    // Notification e-mail au demandeur (seulement s'il a laissé une adresse et
    // que l'opérateur ne l'a pas explicitement désactivée). Best-effort.
    let answerEmailed = false;
    const notify = body?.notifyAsker !== false;
    if (notify && q.asker_email) {
      const esc = (s: string) =>
        String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const html =
        `<p>Bonjour${q.asker_name ? ' ' + esc(q.asker_name) : ''},</p>` +
        `<p>Voici la réponse à votre question sur le lot ` +
        `<strong>${esc(q.lot_title || '')}</strong>` +
        (q.lot_reference ? ` (réf. ${esc(String(q.lot_reference))})` : '') +
        ` :</p>` +
        `<blockquote style="border-left:3px solid #ccc;padding-left:12px;color:#666">` +
        `${esc(String(q.question)).replace(/\n/g, '<br>')}</blockquote>` +
        `<p><strong>Réponse :</strong></p>` +
        `<blockquote style="border-left:3px solid #1476b0;padding-left:12px;color:#334">` +
        `${esc(answer).replace(/\n/g, '<br>')}</blockquote>` +
        (q.lot_id
          ? `<p><a href="https://www.mazadtn.com/lot/${esc(String(q.lot_id))}">Voir le lot</a></p>`
          : '');
      const r = await this.emailService
        .send({
          to: [q.asker_email],
          subject: `Réponse à votre question — ${q.lot_title || 'lot MazadTN'}`,
          html,
        })
        .catch(() => ({ success: false }));
      answerEmailed = !!(r as any)?.success;
    }

    const updated = await this.lotsService.answerQuestion(qid, {
      answer,
      answeredById,
      answeredByName,
      answerEmailed,
    });
    return { success: true, question: updated, answerEmailed };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR)
  @Patch('questions/:qid/status')
  async setQuestionStatus(
    @Param('qid', new ParseUUIDPipe()) qid: string,
    @Body() body: { status?: string },
  ) {
    const status = String(body?.status || '').toLowerCase();
    if (!['open', 'answered', 'closed'].includes(status)) {
      throw new BadRequestException('Statut invalide (open | answered | closed).');
    }
    const updated = await this.lotsService.setQuestionStatus(qid, status);
    if (!updated) throw new BadRequestException('Question introuvable.');
    return { success: true, question: updated };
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
    @Req() req: any,
  ) {
    return this.lotsService.update(id, body, req?.user);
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
  async duplicate(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any) {
    // A3 (8B-3.5) : propage l'identité authentifiée pour l'auteur de l'historisation.
    return this.lotsService.duplicate(id, req?.user);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Delete(':id')
  async remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.lotsService.remove(id);
  }
}
