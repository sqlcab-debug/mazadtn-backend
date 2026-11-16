import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as crypto from 'crypto';
import { SupportTicket } from './entities/support-ticket.entity';
import { SupportTicketMessage } from './entities/support-ticket-message.entity';
import { SupportTicketAssignment } from './entities/support-ticket-assignment.entity';
import { AssignTicketDto } from './dto/assign-ticket.dto';
import { canAssign, allowedTargetRoles, normRole, sellerNeedsOwnSale } from './support-assign.rules';
import {
  SUPPORT_ACTIVE_STATUSES,
  SupportCategory,
  SupportMessageType,
  SupportPriority,
  SupportStatus,
  SupportType,
} from './enums/support.enums';
import { CreateTicketDto, AdminCreateTicketDto } from './dto/create-ticket.dto';
import { ReplyDto } from './dto/reply.dto';
import { UpdateStatusDto } from './dto/update-status.dto';
import { AssignDto } from './dto/assign.dto';
import { SupportVisibilityService } from './support-visibility.service';
import { SupportNotificationsService } from './support-notifications.service';
import { SupportSlaService } from './support-sla.service';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';

/** Acteur normalisé extrait du JWT (+ contexte requête pour l'audit RG-040). */
export interface SupportActor {
  sub: string;
  role: string;
  email?: string;
  fullName?: string;
  ip?: string | null;
  userAgent?: string | null;
}

export interface AdminListFilters {
  status?: string; // statut précis ou 'all'
  priority?: string;
  assignedTo?: string; // 'me' | 'unassigned' | <uuid>
  q?: string; // recherche sujet / numéro
}

@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(
    @InjectRepository(SupportTicket)
    private readonly ticketsRepo: Repository<SupportTicket>,
    @InjectRepository(SupportTicketMessage)
    private readonly messagesRepo: Repository<SupportTicketMessage>,
    @InjectRepository(SupportTicketAssignment)
    private readonly assignmentsRepo: Repository<SupportTicketAssignment>,
    private readonly dataSource: DataSource,
    private readonly visibility: SupportVisibilityService,
    private readonly notifications: SupportNotificationsService,
    private readonly activityLogs: ActivityLogsService,
    private readonly sla: SupportSlaService,
  ) {}

  // ───────────────────────── Audit trail (RG-040) ─────────────────────────
  private async audit(
    action: string,
    actor: SupportActor,
    ticketId: string,
    details: string,
    oldVal?: any,
    newVal?: any,
  ) {
    try {
      await this.activityLogs.create({
        action: `support_${action}`,
        entity: 'support_ticket',
        entityId: ticketId,
        userEmail: actor.email,
        userName: actor.fullName,
        details,
        metadata: {
          actorId: actor.sub,
          actorRole: actor.role,
          ip: actor.ip || null,
          userAgent: actor.userAgent || null,
          old: oldVal ?? null,
          new: newVal ?? null,
        },
      });
    } catch (e: any) {
      this.logger.warn(`audit support_${action} échoué: ${e?.message}`);
    }
  }

  // ───────────────────────── Helpers ─────────────────────────

  /** Génère SUP-YYMMDD-XXXX (XXXX hex aléatoire). */
  private generateTicketNumber(): string {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    return `SUP-${yy}${mm}${dd}-${rand}`;
  }

  private async createWithUniqueNumber(
    partial: Partial<SupportTicket>,
  ): Promise<SupportTicket> {
    let lastErr: any;
    for (let attempt = 0; attempt < 4; attempt++) {
      const ticket = this.ticketsRepo.create({
        ...partial,
        ticketNumber: this.generateTicketNumber(),
      });
      try {
        return await this.ticketsRepo.save(ticket);
      } catch (err: any) {
        // 23505 = violation d'unicité Postgres (collision ticket_number)
        if (err?.code === '23505') {
          lastErr = err;
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error('Impossible de générer un numéro de ticket unique.');
  }

  private async addMessage(
    ticketId: string,
    actor: { sub?: string | null; role: string; fullName?: string },
    body: string,
    isInternal = false,
    messageType?: SupportMessageType,
    matricule?: string | null,
  ): Promise<SupportTicketMessage> {
    const mt =
      messageType ||
      (isInternal ? SupportMessageType.INTERNAL_NOTE : SupportMessageType.PUBLIC);
    const msg = this.messagesRepo.create({
      ticketId,
      authorId: actor.sub || null,
      authorRole: actor.role,
      authorName: actor.fullName || null,
      body,
      isInternal: isInternal || mt === SupportMessageType.INTERNAL_NOTE,
      messageType: mt,
      authorMatricule: matricule || null,
    });
    return this.messagesRepo.save(msg);
  }

  /** Message SYSTEM (créé automatiquement — RG-030). */
  private async addSystemMessage(ticketId: string, body: string) {
    return this.addMessage(
      ticketId,
      { sub: null, role: 'system', fullName: 'Système' },
      body,
      false,
      SupportMessageType.SYSTEM,
    );
  }

  private serializeTicket(t: SupportTicket) {
    return {
      id: t.id,
      ticketNumber: t.ticketNumber,
      reference: t.ticketNumber, // RG-001 alias
      subject: t.subject,
      title: t.subject, // RG-001 alias
      description: t.description,
      category: t.category,
      type: t.type,
      priority: t.priority,
      status: t.status,
      requesterId: t.requesterId,
      requesterRole: t.requesterRole,
      creatorId: t.requesterId, // RG-001 alias
      creatorRole: t.requesterRole, // RG-001 alias
      requesterName: t.requesterName,
      requesterEmail: t.requesterEmail,
      assignedToId: t.assignedToId,
      assignedToName: t.assignedToName,
      assignedRole: t.assignedRole,
      relatedSaleId: t.relatedSaleId,
      relatedLotId: t.relatedLotId,
      paymentId: t.paymentId,
      legalDocumentId: t.legalDocumentId,
      resolvedAt: t.resolvedAt,
      closedAt: t.closedAt,
      dueAt: t.dueAt,
      firstResponseAt: t.firstResponseAt,
      breachedAt: t.breachedAt,
      slaBreached: this.sla.isBreached(t.dueAt, t.resolvedAt),
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  }

  private serializeMessage(m: SupportTicketMessage) {
    return {
      id: m.id,
      authorId: m.authorId,
      authorRole: m.authorRole,
      authorName: m.authorName,
      body: m.body,
      isInternal: m.isInternal,
      messageType: m.messageType,
      authorMatricule: m.authorMatricule,
      createdAt: m.createdAt,
    };
  }

  // ───────────────────── Côté demandeur ───────────────────────

  /** Création par le demandeur lui-même (huissier / superviseur). */
  async createAsRequester(actor: SupportActor, dto: CreateTicketDto) {
    const prio = dto.priority || SupportPriority.NORMAL;
    const dueAt = await this.sla.computeDueAt(prio);
    const ticket = await this.createWithUniqueNumber({
      subject: dto.subject.trim(),
      description: dto.description.trim(),
      category: dto.category || SupportCategory.OTHER,
      type: (dto as any).type || SupportType.AUTRE,
      priority: prio,
      status: SupportStatus.OPEN,
      dueAt,
      requesterId: actor.sub,
      requesterRole: actor.role,
      requesterName: actor.fullName || null,
      requesterEmail: actor.email || null,
      relatedSaleId: dto.relatedSaleId || null,
      relatedLotId: dto.relatedLotId || null,
      paymentId: (dto as any).paymentId || null,
      legalDocumentId: (dto as any).legalDocumentId || null,
    });
    // Le 1er message du fil reprend la description (traçabilité du fil).
    await this.addMessage(ticket.id, actor, dto.description.trim(), false);
    await this.addSystemMessage(ticket.id, `Ticket ouvert par ${actor.role}.`);
    await this.audit('ticket_created', actor, ticket.id, `Ticket ${ticket.ticketNumber} créé (${ticket.type})`);
    // RG-050 : confirmation interne au créateur.
    await this.notifications.notify({
      recipientId: actor.sub,
      ticketId: ticket.id,
      eventType: 'ticket_created',
      title: `Ticket ${ticket.ticketNumber} ouvert`,
      body: ticket.subject,
      recipientEmail: actor.email || null,
    });
    this.logger.log(`Ticket ${ticket.ticketNumber} créé par ${actor.role} ${actor.sub}`);
    return this.serializeTicket(ticket);
  }

  async listMine(userId: string) {
    const tickets = await this.ticketsRepo.find({
      where: { requesterId: userId },
      order: { createdAt: 'DESC' },
    });
    return tickets.map((t) => this.serializeTicket(t));
  }

  async getMine(userId: string, id: string) {
    const ticket = await this.ticketsRepo.findOne({ where: { id, requesterId: userId } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    const messages = await this.messagesRepo.find({
      where: { ticketId: id },
      order: { createdAt: 'ASC' },
    });
    return {
      ticket: this.serializeTicket(ticket),
      // Le demandeur ne voit JAMAIS les notes internes.
      messages: messages.filter((m) => !m.isInternal).map((m) => this.serializeMessage(m)),
    };
  }

  async replyAsRequester(userId: string, id: string, actor: SupportActor, dto: ReplyDto) {
    const ticket = await this.ticketsRepo.findOne({ where: { id, requesterId: userId } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    if (ticket.status === SupportStatus.CLOSED) {
      throw new ForbiddenException('Ce ticket est clôturé.');
    }
    // Un demandeur ne peut jamais poster de note interne.
    const msg = await this.addMessage(id, actor, dto.body.trim(), false);
    // Une réponse du demandeur réveille un ticket en attente.
    if (ticket.status === SupportStatus.WAITING_REQUESTER) {
      ticket.status = SupportStatus.IN_PROGRESS;
      await this.ticketsRepo.save(ticket);
    }
    return this.serializeMessage(msg);
  }

  // ─────────────────────── Côté opérateur ─────────────────────

  /** Création par un opérateur POUR LE COMPTE d'un demandeur (canal manuel). */
  async createOnBehalf(actor: SupportActor, dto: AdminCreateTicketDto) {
    const prio = dto.priority || SupportPriority.NORMAL;
    const dueAt = await this.sla.computeDueAt(prio);
    const ticket = await this.createWithUniqueNumber({
      subject: dto.subject.trim(),
      description: dto.description.trim(),
      category: dto.category || SupportCategory.OTHER,
      type: (dto as any).type || SupportType.AUTRE,
      priority: prio,
      status: SupportStatus.OPEN,
      dueAt,
      requesterId: null, // saisi par l'opérateur — pas de compte connecté
      requesterRole: dto.requesterRole,
      requesterName: dto.requesterName?.trim() || null,
      requesterEmail: dto.requesterEmail?.trim() || null,
      relatedSaleId: dto.relatedSaleId || null,
      relatedLotId: dto.relatedLotId || null,
      paymentId: (dto as any).paymentId || null,
      legalDocumentId: (dto as any).legalDocumentId || null,
    });
    await this.addMessage(ticket.id, actor, dto.description.trim(), false);
    // Trace interne : qui a saisi ce ticket et pour qui.
    await this.addMessage(
      ticket.id,
      actor,
      `Ticket créé par l'opérateur ${actor.fullName || actor.email || actor.sub} pour le compte de ${dto.requesterName || dto.requesterRole}.`,
      true,
    );
    this.logger.log(`Ticket ${ticket.ticketNumber} créé pour le compte de ${dto.requesterRole} par opérateur ${actor.sub}`);
    return this.serializeTicket(ticket);
  }

  /**
   * Création AUTOMATIQUE par le système (Gardien d'exploitation — RG-030).
   * Pas d'acteur connecté : requesterRole='system'. Le 1er message du fil est un
   * message SYSTEM reprenant le détail de l'incident. Retourne le ticket sérialisé
   * (id + ticketNumber) pour corrélation côté appelant.
   */
  async createSystemTicket(input: {
    subject: string;
    description: string;
    category?: SupportCategory;
    type?: SupportType;
    priority?: SupportPriority;
    requesterName?: string;
  }) {
    const prio = input.priority || SupportPriority.HIGH;
    const dueAt = await this.sla.computeDueAt(prio);
    const ticket = await this.createWithUniqueNumber({
      subject: input.subject.slice(0, 200),
      description: input.description,
      category: input.category || SupportCategory.TECHNICAL,
      type: input.type || SupportType.TECHNIQUE,
      priority: prio,
      status: SupportStatus.OPEN,
      dueAt,
      requesterId: null,
      requesterRole: 'system',
      requesterName: input.requesterName || "Gardien d'exploitation",
      requesterEmail: null,
    });
    await this.addSystemMessage(ticket.id, input.description);
    this.logger.warn(
      `[ops] Ticket système ${ticket.ticketNumber} créé (incident backend).`,
    );
    return this.serializeTicket(ticket);
  }

  async adminList(filters: AdminListFilters, actor: SupportActor) {
    const qb = this.ticketsRepo.createQueryBuilder('t');

    if (filters.status && filters.status !== 'all') {
      qb.andWhere('t.status = :status', { status: filters.status });
    }
    if (filters.priority && filters.priority !== 'all') {
      qb.andWhere('t.priority = :priority', { priority: filters.priority });
    }
    if (filters.assignedTo === 'me') {
      qb.andWhere('t.assignedToId = :me', { me: actor.sub });
    } else if (filters.assignedTo === 'unassigned') {
      qb.andWhere('t.assignedToId IS NULL');
    } else if (filters.assignedTo) {
      qb.andWhere('t.assignedToId = :assignee', { assignee: filters.assignedTo });
    }
    if (filters.q) {
      qb.andWhere('(t.subject ILIKE :q OR t.ticketNumber ILIKE :q)', {
        q: `%${filters.q}%`,
      });
    }

    // Tri : priorité décroissante (urgent d'abord) puis plus récent.
    qb.addSelect(
      `CASE t.priority WHEN 'urgent' THEN 4 WHEN 'high' THEN 3 WHEN 'normal' THEN 2 WHEN 'low' THEN 1 ELSE 0 END`,
      'prio_weight',
    )
      .orderBy('prio_weight', 'DESC')
      .addOrderBy('t.created_at', 'DESC')
      .limit(500);

    const tickets = await qb.getMany();
    return tickets.map((t) => this.serializeTicket(t));
  }

  async adminStats() {
    const rows = await this.ticketsRepo
      .createQueryBuilder('t')
      .select('t.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('t.status')
      .getRawMany();

    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const r of rows) {
      const n = parseInt(r.count, 10) || 0;
      byStatus[r.status] = n;
      total += n;
    }
    const active = SUPPORT_ACTIVE_STATUSES.reduce(
      (sum, s) => sum + (byStatus[s] || 0),
      0,
    );
    const urgent = await this.ticketsRepo.count({
      where: [
        { priority: SupportPriority.URGENT, status: SupportStatus.OPEN },
        { priority: SupportPriority.URGENT, status: SupportStatus.IN_PROGRESS },
      ],
    });

    return {
      total,
      active,
      urgent,
      open: byStatus[SupportStatus.OPEN] || 0,
      in_progress: byStatus[SupportStatus.IN_PROGRESS] || 0,
      waiting_requester: byStatus[SupportStatus.WAITING_REQUESTER] || 0,
      resolved: byStatus[SupportStatus.RESOLVED] || 0,
      closed: byStatus[SupportStatus.CLOSED] || 0,
    };
  }

  async adminGetOne(id: string) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    const messages = await this.messagesRepo.find({
      where: { ticketId: id },
      order: { createdAt: 'ASC' },
    });
    return {
      ticket: this.serializeTicket(ticket),
      // L'opérateur voit TOUT (y compris les notes internes).
      messages: messages.map((m) => this.serializeMessage(m)),
    };
  }

  async adminReply(id: string, actor: SupportActor, dto: ReplyDto) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    const msg = await this.addMessage(id, actor, dto.body.trim(), !!dto.isInternal);

    // Une réponse publique (non interne) sur un ticket ouvert le passe en cours.
    let dirty = false;
    if (!dto.isInternal && ticket.status === SupportStatus.OPEN) {
      ticket.status = SupportStatus.IN_PROGRESS;
      if (!ticket.assignedToId) {
        ticket.assignedToId = actor.sub;
        ticket.assignedToName = actor.fullName || null;
        ticket.assignedRole = actor.role;
      }
      dirty = true;
    }
    // SLA EVOL 4 : 1ère réponse opérateur.
    if (!dto.isInternal && !ticket.firstResponseAt) {
      ticket.firstResponseAt = new Date();
      dirty = true;
    }
    if (dirty) await this.ticketsRepo.save(ticket);
    await this.audit(
      dto.isInternal ? 'internal_note_added' : 'message_added',
      actor,
      id,
      dto.isInternal ? 'Note interne ajoutée' : 'Réponse opérateur',
    );
    // RG-050 : notifier le créateur d'une réponse publique.
    if (!dto.isInternal && ticket.requesterId) {
      await this.notifications.notify({
        recipientId: ticket.requesterId,
        ticketId: id,
        eventType: 'message_added',
        title: `Nouvelle réponse — ${ticket.ticketNumber}`,
        body: ticket.subject,
        recipientEmail: ticket.requesterEmail,
      });
    }
    return this.serializeMessage(msg);
  }

  async adminSetStatus(id: string, actor: SupportActor, dto: UpdateStatusDto) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');

    const prev = ticket.status;
    ticket.status = dto.status;
    if (dto.status === SupportStatus.RESOLVED && !ticket.resolvedAt) {
      ticket.resolvedAt = new Date();
    }
    if (dto.status === SupportStatus.CLOSED) {
      ticket.closedAt = new Date();
      if (!ticket.resolvedAt) ticket.resolvedAt = new Date();
    }
    if (
      dto.status === SupportStatus.OPEN ||
      dto.status === SupportStatus.IN_PROGRESS
    ) {
      // Réouverture → on efface les timestamps de fin.
      ticket.resolvedAt = null;
      ticket.closedAt = null;
    }
    await this.ticketsRepo.save(ticket);

    // Message SYSTEM visible + trace.
    await this.addSystemMessage(id, `Statut : ${prev} → ${dto.status}${dto.note ? ` — ${dto.note}` : ''}`);
    const auditAction =
      dto.status === SupportStatus.CLOSED
        ? 'ticket_closed'
        : (prev === SupportStatus.CLOSED || prev === SupportStatus.RESOLVED) &&
          (dto.status === SupportStatus.OPEN || dto.status === SupportStatus.IN_PROGRESS)
        ? 'ticket_reopened'
        : 'status_changed';
    await this.audit(auditAction, actor, id, `Statut ${prev} → ${dto.status}`, prev, dto.status);
    if (ticket.requesterId) {
      await this.notifications.notify({
        recipientId: ticket.requesterId,
        ticketId: id,
        eventType: auditAction,
        title: `Statut mis à jour — ${ticket.ticketNumber}`,
        body: `${prev} → ${dto.status}`,
        recipientEmail: ticket.requesterEmail,
      });
    }
    return this.serializeTicket(ticket);
  }

  async adminAssign(id: string, actor: SupportActor, dto: AssignDto) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');

    const prevAssignee = ticket.assignedToId;
    if (dto.assignedToId) {
      ticket.assignedToId = dto.assignedToId;
      ticket.assignedToName = dto.assignedToName?.trim() || null;
      ticket.assignedRole = (dto as any).assignedRole || ticket.assignedRole || null;
    } else {
      // Pas d'id → auto-assignation à l'opérateur courant.
      ticket.assignedToId = actor.sub;
      ticket.assignedToName = actor.fullName || null;
      ticket.assignedRole = actor.role;
    }
    if (ticket.status === SupportStatus.OPEN) {
      ticket.status = SupportStatus.IN_PROGRESS;
    }
    await this.ticketsRepo.save(ticket);
    await this.addSystemMessage(id, `Ticket assigné à ${ticket.assignedToName || ticket.assignedToId}.`);
    await this.audit('ticket_assigned', actor, id, `Assigné à ${ticket.assignedToName || ticket.assignedToId}`, prevAssignee, ticket.assignedToId);
    if (ticket.assignedToId && ticket.assignedToId !== actor.sub) {
      await this.notifications.notify({
        recipientId: ticket.assignedToId,
        ticketId: id,
        eventType: 'assigned',
        title: `Ticket assigné — ${ticket.ticketNumber}`,
        body: ticket.subject,
      });
    }
    return this.serializeTicket(ticket);
  }

  // ───────────────────────── Support-Assign (multi-rôles) ─────────────────────────
  /**
   * Assignation / réassignation d'un ticket vers un opérateur, selon la matrice de
   * rôles (admin/superviseur/huissier/vendeur). Acheteur refusé. Vendeur limité à
   * un ticket lié à sa propre vente. Historique + audit + notification.
   */
  async assignTicket(id: string, actor: SupportActor, dto: AssignTicketDto) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');

    const actorRole = normRole(actor.role);
    if (actorRole === 'buyer' || actorRole === 'guest' || !actorRole) {
      throw new ForbiddenException('Assignation non autorisée pour ce rôle.');
    }

    // Permission d'agir sur ce ticket (admin/superviseur : large ; autres : périmètre visible).
    const isAdminOrSup = ['admin', 'super_admin', 'supervisor'].includes(actorRole);
    if (!isAdminOrSup) {
      const canView = await this.visibility.canView({ sub: actor.sub, role: actor.role }, ticket);
      if (!canView) throw new ForbiddenException('Ticket hors de votre périmètre.');
    }

    // Cible : rôle AUTORITAIRE lu en base (on ne fait pas confiance au client).
    const target = (
      await this.dataSource.query(
        `SELECT id, role, first_name, last_name, email FROM mazadtn.users WHERE id = $1`,
        [dto.assignedToId],
      )
    )?.[0];
    if (!target) throw new NotFoundException('Utilisateur cible introuvable.');
    const targetRole = normRole(target.role);

    if (!canAssign(actor.role, targetRole)) {
      throw new ForbiddenException(`Assignation ${actorRole} → ${targetRole} non autorisée (règles métier).`);
    }

    // Règle vendeur : uniquement sur un ticket lié à SA vente (ou dont il est le demandeur).
    if (sellerNeedsOwnSale(actor.role)) {
      let own = ticket.requesterId === actor.sub;
      if (!own && ticket.relatedSaleId) {
        const ids = await this.visibility.accessibleSaleIds({ sub: actor.sub, role: actor.role });
        own = !!ids && ids.has(ticket.relatedSaleId);
      }
      if (!own) {
        throw new ForbiddenException('Le vendeur ne peut assigner qu\'un ticket lié à sa propre vente.');
      }
    }

    const prev = ticket.assignedToId;
    const targetName =
      [target.first_name, target.last_name].filter(Boolean).join(' ').trim() || target.email || null;
    const isReassign = !!prev && prev !== target.id;

    ticket.assignedToId = target.id;
    ticket.assignedToName = targetName;
    ticket.assignedRole = targetRole;
    ticket.assignedByUserId = actor.sub;
    ticket.assignedAt = new Date();
    if (ticket.status === SupportStatus.OPEN) ticket.status = SupportStatus.IN_PROGRESS;
    await this.ticketsRepo.save(ticket);

    // Historique (append-only logique).
    await this.assignmentsRepo.save(
      this.assignmentsRepo.create({
        ticketId: id,
        assignedFrom: prev || null,
        assignedTo: target.id,
        assignedRole: targetRole,
        assignedBy: actor.sub,
        comment: dto.comment?.trim() || null,
      }),
    );

    await this.addSystemMessage(
      id,
      `Ticket ${isReassign ? 'réassigné' : 'assigné'} à ${targetName} (${targetRole}).${dto.comment ? ' — ' + dto.comment.trim() : ''}`,
    );
    await this.audit(
      isReassign ? 'ticket_reassigned' : 'ticket_assigned',
      actor,
      id,
      `${isReassign ? 'Réassigné' : 'Assigné'} à ${targetName} (${targetRole})`,
      prev,
      target.id,
    );
    if (target.id !== actor.sub) {
      await this.notifications.notify({
        recipientId: target.id,
        ticketId: id,
        eventType: isReassign ? 'reassigned' : 'assigned',
        title: `Ticket ${isReassign ? 'réassigné' : 'assigné'} — ${ticket.ticketNumber}`,
        body: ticket.subject,
      });
    }
    return this.serializeTicket(ticket);
  }

  /** Historique d'assignation d'un ticket (visible créateur/assigné/admin/sup). */
  async listAssignments(id: string, actor: SupportActor) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    const actorRole = normRole(actor.role);
    const isAdminOrSup = ['admin', 'super_admin', 'supervisor'].includes(actorRole);
    if (!isAdminOrSup) {
      const canView = await this.visibility.canView({ sub: actor.sub, role: actor.role }, ticket);
      if (!canView) throw new ForbiddenException('Ticket hors de votre périmètre.');
    }
    return this.assignmentsRepo.find({ where: { ticketId: id }, order: { assignedAt: 'DESC' } });
  }

  /** Liste des opérateurs assignables pour un rôle cible donné (alimente le menu déroulant). */
  async assignableUsers(actor: SupportActor, targetRole: string) {
    const role = normRole(targetRole);
    if (!allowedTargetRoles(actor.role).includes(role)) {
      throw new ForbiddenException(`Vous ne pouvez pas assigner vers le rôle ${role}.`);
    }
    const roleValues =
      role === 'bailiff'
        ? ['bailiff', 'huissier', 'auctioneer']
        : role === 'seller'
          ? ['seller', 'vendeur', 'vendor']
          : [role];
    const rows = await this.dataSource.query(
      `SELECT id, first_name, last_name, email, role
         FROM mazadtn.users
        WHERE LOWER(role) = ANY($1) AND COALESCE(status,'active') NOT IN ('disabled','banned','deleted')
        ORDER BY created_at DESC
        LIMIT 200`,
      [roleValues],
    );
    return rows.map((u: any) => ({
      id: u.id,
      name: [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.email || u.id,
      role: normRole(u.role),
    }));
  }

  // ═══════════════════ Multi-espaces (RG-011/012/013/020) ═══════════════════

  /** Liste des tickets VISIBLES par l'acteur (admin = tous ; sinon créateur/assigné/vente). */
  async listVisible(actor: SupportActor, filters: AdminListFilters) {
    const qb = this.ticketsRepo.createQueryBuilder('t');
    if (filters.status && filters.status !== 'all') qb.andWhere('t.status = :s', { s: filters.status });
    if (filters.priority && filters.priority !== 'all') qb.andWhere('t.priority = :p', { p: filters.priority });
    if (filters.q) qb.andWhere('(t.subject ILIKE :q OR t.ticketNumber ILIKE :q)', { q: `%${filters.q}%` });

    if (!this.visibility.isAdmin(actor.role)) {
      const saleIds = await this.visibility.accessibleSaleIds(actor);
      const ids = saleIds ? Array.from(saleIds) : [];
      if (ids.length > 0) {
        qb.andWhere('(t.requester_id = :me OR t.assigned_to_id = :me OR t.related_sale_id IN (:...sids))', {
          me: actor.sub,
          sids: ids,
        });
      } else {
        qb.andWhere('(t.requester_id = :me OR t.assigned_to_id = :me)', { me: actor.sub });
      }
    }
    qb.orderBy('t.created_at', 'DESC').limit(500);
    const tickets = await qb.getMany();
    return tickets.map((t) => this.serializeTicket(t));
  }

  /** Détail visible (403 si non autorisé — RG-020). Messages internes masqués hors admin. */
  async getVisible(actor: SupportActor, id: string) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    if (!(await this.visibility.canView(actor, ticket))) {
      throw new ForbiddenException('Accès non autorisé à ce ticket.');
    }
    const isAdmin = this.visibility.isAdmin(actor.role);
    const messages = await this.messagesRepo.find({ where: { ticketId: id }, order: { createdAt: 'ASC' } });
    return {
      ticket: this.serializeTicket(ticket),
      messages: messages
        .filter((m) => isAdmin || !m.isInternal) // notes internes = admin uniquement (RG-030)
        .map((m) => this.serializeMessage(m)),
    };
  }

  /** Réponse d'un participant autorisé (public). RG-020 + RG-050. */
  async replyVisible(actor: SupportActor, id: string, dto: ReplyDto) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    if (!(await this.visibility.canView(actor, ticket))) {
      throw new ForbiddenException('Accès non autorisé à ce ticket.');
    }
    if (ticket.status === SupportStatus.CLOSED) throw new ForbiddenException('Ce ticket est clôturé.');
    const isAdmin = this.visibility.isAdmin(actor.role);
    // Un non-admin ne peut JAMAIS poster de note interne (RG-030).
    const internal = isAdmin ? !!dto.isInternal : false;
    const msg = await this.addMessage(id, actor, dto.body.trim(), internal);
    if (!internal && ticket.status === SupportStatus.WAITING_REQUESTER) {
      ticket.status = SupportStatus.IN_PROGRESS;
      await this.ticketsRepo.save(ticket);
    }
    await this.audit(internal ? 'internal_note_added' : 'message_added', actor, id, 'Message ajouté');
    // Notifier l'autre partie (créateur ↔ assigné).
    if (!internal) {
      const otherId = actor.sub === ticket.requesterId ? ticket.assignedToId : ticket.requesterId;
      if (otherId) {
        await this.notifications.notify({
          recipientId: otherId,
          ticketId: id,
          eventType: 'message_added',
          title: `Nouveau message — ${ticket.ticketNumber}`,
          body: ticket.subject,
        });
      }
    }
    return this.serializeMessage(msg);
  }

  /** Demande de document / correction (RG-012/013) — message public typé + notif. */
  async requestAction(actor: SupportActor, id: string, kind: 'document' | 'correction', note?: string) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    if (!(await this.visibility.canView(actor, ticket))) throw new ForbiddenException('Accès non autorisé.');
    const label = kind === 'document' ? 'Demande de document' : 'Demande de correction';
    await this.addMessage(id, actor, `${label}${note ? ` : ${note}` : ''}`, false);
    if (ticket.status !== SupportStatus.CLOSED) {
      ticket.status = SupportStatus.WAITING_REQUESTER;
      await this.ticketsRepo.save(ticket);
    }
    await this.audit('message_added', actor, id, label);
    if (ticket.requesterId && ticket.requesterId !== actor.sub) {
      await this.notifications.notify({
        recipientId: ticket.requesterId,
        ticketId: id,
        eventType: 'document_requested',
        title: `${label} — ${ticket.ticketNumber}`,
        body: note || ticket.subject,
        recipientEmail: ticket.requesterEmail,
      });
    }
    return this.serializeTicket(ticket);
  }

  /** Escalade vers l'admin (RG-011 superviseur). Message SYSTEM + priorité haute + audit. */
  async escalate(actor: SupportActor, id: string, note?: string) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    if (!(await this.visibility.canView(actor, ticket))) throw new ForbiddenException('Accès non autorisé.');
    if (ticket.priority === SupportPriority.LOW || ticket.priority === SupportPriority.NORMAL) {
      ticket.priority = SupportPriority.HIGH;
    }
    await this.ticketsRepo.save(ticket);
    await this.addSystemMessage(id, `Escalade admin demandée par ${actor.role}${note ? ` : ${note}` : ''}.`);
    await this.audit('escalated', actor, id, 'Escalade admin');
    return this.serializeTicket(ticket);
  }

  /** Changement de priorité (admin — RG-010). */
  async setPriority(id: string, actor: SupportActor, priority: SupportPriority) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    const prev = ticket.priority;
    ticket.priority = priority;
    await this.ticketsRepo.save(ticket);
    await this.addSystemMessage(id, `Priorité : ${prev} → ${priority}.`);
    await this.audit('priority_changed', actor, id, `Priorité ${prev} → ${priority}`, prev, priority);
    return this.serializeTicket(ticket);
  }

  /** F1.4 EVOL 2 — Réponse OFFICIELLE huissier (nom + matricule + date). */
  async officialBailiffReply(actor: SupportActor, id: string, body: string) {
    const ticket = await this.ticketsRepo.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket introuvable.');
    if (!(await this.visibility.canView(actor, ticket))) throw new ForbiddenException('Accès non autorisé.');
    // Matricule = numéro de carte de l'office huissier (si disponible).
    let matricule: string | null = null;
    try {
      const r = await this.dataSource.query(
        `SELECT bo.lawyer_card_number AS m
           FROM mazadtn.users u
           LEFT JOIN mazadtn.bailiff_offices bo ON bo.id = u.bailiff_office_id
          WHERE u.id = $1 LIMIT 1`,
        [actor.sub],
      );
      matricule = r?.[0]?.m || null;
    } catch { /* best-effort */ }

    const msg = await this.addMessage(id, actor, body.trim(), false, SupportMessageType.OFFICIAL_BAILIFF, matricule);
    let dirty = false;
    if (!ticket.firstResponseAt) { ticket.firstResponseAt = new Date(); dirty = true; }
    if (ticket.status === SupportStatus.OPEN) { ticket.status = SupportStatus.IN_PROGRESS; dirty = true; }
    if (dirty) await this.ticketsRepo.save(ticket);

    await this.audit('official_bailiff_reply', actor, id, `Réponse officielle huissier (matricule ${matricule || 'n/a'})`);
    if (ticket.requesterId && ticket.requesterId !== actor.sub) {
      await this.notifications.notify({
        recipientId: ticket.requesterId,
        ticketId: id,
        eventType: 'message_added',
        title: `Réponse officielle huissier — ${ticket.ticketNumber}`,
        body: ticket.subject,
        recipientEmail: ticket.requesterEmail,
      });
    }
    return { ...this.serializeMessage(msg), official: true };
  }
}
