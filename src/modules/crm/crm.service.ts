import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as crypto from 'crypto';
import { CrmClientProfile } from './entities/crm-client-profile.entity';
import { CrmNote } from './entities/crm-note.entity';
import { CrmRelance } from './entities/crm-relance.entity';
import { CrmCustomerStatus, CrmNoteType, CrmRelancePriority, CrmRelanceStatus } from './enums/crm.enums';
import { CrmScoringService } from './services/crm-scoring.service';
import { CrmConfigService } from './services/crm-config.service';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';
import { AddNoteDto, UpdateNoteDto } from './dto/add-note.dto';
import { BlacklistDto } from './dto/blacklist.dto';
import { ListClientsQueryDto } from './dto/list-clients.query.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { CreateRelanceDto, UpdateRelanceDto, ListRelancesQueryDto } from './dto/relance.dto';

/** Acteur (opérateur admin) extrait du JWT — pour l'audit. */
export interface CrmActor {
  sub: string;
  role: string;
  email?: string;
  fullName?: string;
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * CrmService — CRM Admin MVP (validation finale).
 *
 * 100 % ADDITIF, isolé : écrit UNIQUEMENT dans crm_client_profiles / crm_notes /
 * crm_relances. Lit les tables métier en LECTURE SEULE (scoring + identité).
 * Ne touche à aucun workflow enchères/paiement/publication/huissier/superviseur/vendeur.
 */
@Injectable()
export class CrmService {
  private readonly logger = new Logger(CrmService.name);

  constructor(
    @InjectRepository(CrmClientProfile) private readonly repo: Repository<CrmClientProfile>,
    @InjectRepository(CrmNote) private readonly notesRepo: Repository<CrmNote>,
    @InjectRepository(CrmRelance) private readonly relancesRepo: Repository<CrmRelance>,
    private readonly dataSource: DataSource,
    private readonly scoring: CrmScoringService,
    private readonly activityLogs: ActivityLogsService,
    private readonly config: CrmConfigService,
  ) {}

  /**
   * Auto-enrôlement à la création d'un utilisateur (hook non bloquant).
   * Crée/rafraîchit le profil CRM d'un nouvel acheteur/vendeur dès l'inscription.
   * NE LÈVE JAMAIS : toute erreur est isolée pour ne pas impacter l'inscription.
   * No-op si CRM désactivé ou si le rôle n'est pas un rôle client.
   */
  async autoEnroll(userId: string): Promise<void> {
    try {
      if (!userId || !this.config.enabled) return;
      const row = (await this.dataSource.query(`SELECT role FROM mazadtn.users WHERE id = $1`, [userId]))?.[0];
      const role = String(row?.role || '').toLowerCase();
      const clientRoles = ['buyer', 'encherisseur', 'seller', 'vendeur', 'vendor'];
      if (!clientRoles.includes(role)) return; // n'enrôle que les clients (pas admin/superviseur/huissier)
      await this.upsertProfile(userId);
    } catch (e: any) {
      this.logger.warn(`autoEnroll ${userId} échoué (non bloquant): ${e?.message}`);
    }
  }

  // ───────────────────────── Dashboard ─────────────────────────
  async dashboard() {
    const row = (
      await this.dataSource.query(`
        SELECT
          (SELECT COUNT(*) FROM mazadtn.crm_client_profiles WHERE customer_status = 'PROSPECT')                                                                AS prospects,
          (SELECT COUNT(*) FROM mazadtn.crm_client_profiles WHERE profile_type IN ('SELLER','BOTH') AND customer_status IN ('ACTIVE','VIP') AND is_blacklisted = false) AS active_sellers,
          (SELECT COUNT(*) FROM mazadtn.crm_client_profiles WHERE profile_type IN ('BUYER','BOTH')  AND customer_status IN ('ACTIVE','VIP') AND is_blacklisted = false) AS active_buyers,
          (SELECT COUNT(*) FROM mazadtn.crm_client_profiles WHERE is_blacklisted = true)                                                                       AS blacklisted,
          (SELECT COUNT(*) FROM mazadtn.crm_relances WHERE status IN ('todo','in_progress'))                                                                   AS pending_relances,
          (SELECT COALESCE(SUM(total_revenue_generated),0) FROM mazadtn.crm_client_profiles)                                                                   AS revenue_generated
      `)
    )?.[0] ?? {};
    const n = (v: any) => Number(v ?? 0);
    return {
      prospects: n(row.prospects),
      activeSellers: n(row.active_sellers),
      activeBuyers: n(row.active_buyers),
      blacklisted: n(row.blacklisted),
      pendingRelances: n(row.pending_relances),
      revenueGenerated: n(row.revenue_generated),
    };
  }

  // ───────────────────────── Liste (filtres + pagination + identité) ─────────────────────────
  async listClients(query: ListClientsQueryDto) {
    const page = query.page && query.page > 0 ? Number(query.page) : 1;
    const limit = query.limit && query.limit > 0 ? Number(query.limit) : 25;

    const where: string[] = [];
    const params: any[] = [];
    const add = (clause: string, val: any) => {
      params.push(val);
      where.push(clause.replace('$?', `$${params.length}`));
    };
    if (query.status) add('p.customer_status = $?', query.status);
    if (query.risk) add('p.risk_level = $?', query.risk);
    if (query.vip === 'true') add('p.customer_status = $?', CrmCustomerStatus.VIP);
    if (query.blacklist === 'true') where.push('p.is_blacklisted = true');
    // Clients ACTIFS = ACTIVE ou VIP, non blacklistés (même définition que les compteurs du dashboard).
    if (query.active === 'true') where.push("p.customer_status IN ('ACTIVE','VIP') AND p.is_blacklisted = false");
    if (query.type === 'SELLER') where.push("p.profile_type IN ('SELLER','BOTH')");
    if (query.type === 'BUYER') where.push("p.profile_type IN ('BUYER','BOTH')");
    if (query.q) {
      params.push(`%${query.q}%`);
      const i = params.length;
      where.push(`(p.crm_reference ILIKE $${i} OR u.email ILIKE $${i} OR u.first_name ILIKE $${i} OR u.last_name ILIKE $${i})`);
    }

    // Recherche multi-champs Nom / Email / Téléphone, combinée en ET ou OU.
    // Chaque champ non vide produit un prédicat ; le groupe est ANDé avec le reste.
    const searchPreds: string[] = [];
    const name = (query.name || '').trim();
    const email = (query.email || '').trim();
    const phoneDigits = (query.phone || '').replace(/\D/g, '');
    if (name) {
      params.push(`%${name}%`);
      const i = params.length;
      searchPreds.push(
        `(u.first_name ILIKE $${i} OR u.last_name ILIKE $${i} ` +
        `OR (COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')) ILIKE $${i} ` +
        `OR p.crm_reference ILIKE $${i})`,
      );
    }
    if (email) {
      params.push(`%${email}%`);
      searchPreds.push(`u.email ILIKE $${params.length}`);
    }
    if (phoneDigits.length >= 3) {
      params.push(`%${phoneDigits}%`);
      // Compare les chiffres seuls (tolère espaces/+216/tirets) sur phone + phone_mobile.
      searchPreds.push(
        `regexp_replace(COALESCE(u.phone,'') || ' ' || COALESCE(u.phone_mobile,''), '\\D', '', 'g') LIKE $${params.length}`,
      );
    }
    if (searchPreds.length > 0) {
      const joiner = String(query.match || 'OU').toUpperCase() === 'ET' ? ' AND ' : ' OR ';
      where.push(`(${searchPreds.join(joiner)})`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const total = Number(
      (await this.dataSource.query(
        `SELECT COUNT(*) AS c FROM mazadtn.crm_client_profiles p LEFT JOIN mazadtn.users u ON u.id = p.user_id ${whereSql}`,
        params,
      ))?.[0]?.c ?? 0,
    );

    const rows = await this.dataSource.query(
      `SELECT p.*, u.email, u.first_name, u.last_name, u.phone, u.phone_mobile, u.city,
              u.role AS user_role, u.created_at AS user_created_at
         FROM mazadtn.crm_client_profiles p
         LEFT JOIN mazadtn.users u ON u.id = p.user_id
         ${whereSql}
         ORDER BY p.loyalty_score DESC, p.created_at DESC
         LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      params,
    );

    return {
      items: rows.map((r: any) => this.rowToClient(r)),
      total,
      page,
      limit,
      pages: Math.ceil(total / limit) || 1,
    };
  }

  // ───────────────────────── Détail (identité + notes + relances + audit) ─────────────────────────
  async getOne(id: string, actor: CrmActor) {
    const rows = await this.dataSource.query(
      `SELECT p.*, u.email, u.first_name, u.last_name, u.phone, u.phone_mobile, u.city,
              u.role AS user_role, u.created_at AS user_created_at
         FROM mazadtn.crm_client_profiles p
         LEFT JOIN mazadtn.users u ON u.id = p.user_id
        WHERE p.id = $1`,
      [id],
    );
    if (!rows?.length) throw new NotFoundException('Profil CRM introuvable.');
    const client = this.rowToClient(rows[0]);
    const [notes, relances] = await Promise.all([
      this.notesRepo.find({ where: { profileId: id }, order: { createdAt: 'DESC' } }),
      this.relancesRepo.find({ where: { profileId: id }, order: { createdAt: 'DESC' } }),
    ]);
    await this.audit('client_viewed', actor, id, `Consultation du profil ${client.crmReference}`);
    return { ...client, notes, relances };
  }

  // ───────────────────────── Modifier profil (statut manuel / tags) ─────────────────────────
  async updateProfile(id: string, dto: UpdateProfileDto, actor: CrmActor) {
    const profile = await this.getOrThrow(id);
    const before = { customerStatus: profile.customerStatus, tags: profile.tags };
    if (dto.customerStatus !== undefined) {
      profile.customerStatus = dto.customerStatus;
      profile.statusManual = true; // verrouille contre la synchro
      if (dto.customerStatus === CrmCustomerStatus.BLACKLIST) profile.isBlacklisted = true;
    }
    if (dto.tags !== undefined) profile.tags = dto.tags;
    await this.repo.save(profile);
    await this.audit('profile_updated', actor, id, `Modification profil ${profile.crmReference}`, before, {
      customerStatus: profile.customerStatus,
      tags: profile.tags,
    });
    return profile;
  }

  // ───────────────────────── Notes (CRUD + audit) ─────────────────────────
  async addNote(profileId: string, dto: AddNoteDto, actor: CrmActor) {
    const profile = await this.getOrThrow(profileId);
    const note = await this.notesRepo.save(
      this.notesRepo.create({
        profileId,
        type: dto.type || CrmNoteType.AUTRE,
        comment: dto.comment.trim(),
        authorId: actor.sub || null,
        authorName: actor.fullName || actor.email || actor.role || null,
      }),
    );
    await this.audit('note_added', actor, profileId, `Note (${note.type}) ajoutée à ${profile.crmReference}`, null, {
      noteId: note.id,
      type: note.type,
    });
    return note;
  }

  async listNotes(profileId: string) {
    return this.notesRepo.find({ where: { profileId }, order: { createdAt: 'DESC' } });
  }

  async updateNote(noteId: string, dto: UpdateNoteDto, actor: CrmActor) {
    const note = await this.notesRepo.findOne({ where: { id: noteId } });
    if (!note) throw new NotFoundException('Note introuvable.');
    if (dto.type !== undefined) note.type = dto.type;
    if (dto.comment !== undefined) note.comment = dto.comment.trim();
    await this.notesRepo.save(note);
    await this.audit('note_updated', actor, note.profileId, `Note ${noteId} modifiée`, null, { type: note.type });
    return note;
  }

  async deleteNote(noteId: string, actor: CrmActor) {
    const note = await this.notesRepo.findOne({ where: { id: noteId } });
    if (!note) throw new NotFoundException('Note introuvable.');
    await this.notesRepo.delete(noteId);
    await this.audit('note_deleted', actor, note.profileId, `Note ${noteId} supprimée`, { type: note.type });
    return { deleted: true, id: noteId };
  }

  // ───────────────────────── Relances (CRUD + audit) ─────────────────────────
  async createRelance(dto: CreateRelanceDto, actor: CrmActor) {
    const profile = await this.getOrThrow(dto.profileId);
    const relance = await this.relancesRepo.save(
      this.relancesRepo.create({
        profileId: dto.profileId,
        subject: dto.subject.trim(),
        dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
        priority: dto.priority || CrmRelancePriority.NORMAL,
        status: CrmRelanceStatus.TODO,
        createdById: actor.sub || null,
        createdByName: actor.fullName || actor.email || actor.role || null,
      }),
    );
    await this.audit('relance_created', actor, dto.profileId, `Relance créée pour ${profile.crmReference}`, null, {
      relanceId: relance.id,
      subject: relance.subject,
    });
    return relance;
  }

  async listRelances(query: ListRelancesQueryDto) {
    const page = query.page && query.page > 0 ? Number(query.page) : 1;
    const limit = query.limit && query.limit > 0 ? Number(query.limit) : 50;
    const where: string[] = [];
    const params: any[] = [];
    if (query.status) {
      params.push(query.status);
      where.push(`r.status = $${params.length}`);
    }
    if (query.profileId) {
      params.push(query.profileId);
      where.push(`r.profile_id = $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number(
      (await this.dataSource.query(`SELECT COUNT(*) AS c FROM mazadtn.crm_relances r ${whereSql}`, params))?.[0]?.c ?? 0,
    );
    const rows = await this.dataSource.query(
      `SELECT r.*, p.crm_reference, u.email, u.first_name, u.last_name
         FROM mazadtn.crm_relances r
         LEFT JOIN mazadtn.crm_client_profiles p ON p.id = r.profile_id
         LEFT JOIN mazadtn.users u ON u.id = p.user_id
         ${whereSql}
         ORDER BY (r.status IN ('todo','in_progress')) DESC, r.due_at ASC NULLS LAST, r.created_at DESC
         LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      params,
    );
    return {
      items: rows.map((r: any) => ({
        id: r.id,
        profileId: r.profile_id,
        subject: r.subject,
        dueAt: r.due_at,
        priority: r.priority,
        status: r.status,
        createdByName: r.created_by_name,
        createdAt: r.created_at,
        client: {
          crmReference: r.crm_reference,
          name: [r.first_name, r.last_name].filter(Boolean).join(' ') || r.email || '—',
        },
      })),
      total,
      page,
      limit,
      pages: Math.ceil(total / limit) || 1,
    };
  }

  async updateRelance(id: string, dto: UpdateRelanceDto, actor: CrmActor) {
    const relance = await this.relancesRepo.findOne({ where: { id } });
    if (!relance) throw new NotFoundException('Relance introuvable.');
    if (dto.subject !== undefined) relance.subject = dto.subject.trim();
    if (dto.dueAt !== undefined) relance.dueAt = dto.dueAt ? new Date(dto.dueAt) : null;
    if (dto.priority !== undefined) relance.priority = dto.priority;
    if (dto.status !== undefined) relance.status = dto.status;
    await this.relancesRepo.save(relance);
    await this.audit('relance_updated', actor, relance.profileId, `Relance ${id} modifiée`, null, {
      relanceId: id,
      status: relance.status,
    });
    return relance;
  }

  async deleteRelance(id: string, actor: CrmActor) {
    const relance = await this.relancesRepo.findOne({ where: { id } });
    if (!relance) throw new NotFoundException('Relance introuvable.');
    await this.relancesRepo.delete(id);
    await this.audit('relance_deleted', actor, relance.profileId, `Relance ${id} supprimée`);
    return { deleted: true, id };
  }

  // ───────────────────────── Blacklist (+ audit + historique) ─────────────────────────
  async blacklist(id: string, dto: BlacklistDto, actor: CrmActor) {
    const profile = await this.getOrThrow(id);
    const before = { isBlacklisted: profile.isBlacklisted, status: profile.customerStatus };
    profile.isBlacklisted = true;
    profile.blacklistReason = dto.reason.trim();
    profile.customerStatus = CrmCustomerStatus.BLACKLIST;
    profile.statusManual = true;
    await this.repo.save(profile);
    await this.audit('client_blacklisted', actor, id, `Blacklist ${profile.crmReference}`, before, {
      reason: dto.reason.trim(),
    });
    return profile;
  }

  async unblacklist(id: string, actor: CrmActor) {
    const profile = await this.getOrThrow(id);
    const before = { isBlacklisted: profile.isBlacklisted, status: profile.customerStatus };
    profile.isBlacklisted = false;
    profile.blacklistReason = null;
    profile.statusManual = false;
    try {
      const computed = await this.scoring.calculateCrmScores(profile.userId);
      profile.customerStatus = computed.customerStatus;
      profile.riskLevel = computed.riskLevel;
    } catch (e: any) {
      this.logger.warn(`unblacklist: recalcul scores échoué (${e?.message}) — statut ACTIVE par défaut`);
      profile.customerStatus = CrmCustomerStatus.ACTIVE;
    }
    await this.repo.save(profile);
    await this.audit('client_unblacklisted', actor, id, `Retrait blacklist ${profile.crmReference}`, before);
    return profile;
  }

  // ───────────────────────── Création / synchronisation ─────────────────────────
  async createOrSyncProfile(userId: string, actor: CrmActor) {
    const user = (await this.dataSource.query(`SELECT id FROM mazadtn.users WHERE id = $1`, [userId]))?.[0];
    if (!user) throw new NotFoundException('Utilisateur introuvable.');
    const profile = await this.upsertProfile(userId);
    await this.audit('profile_synced', actor, profile.id, `Synchronisation profil ${profile.crmReference}`);
    return profile;
  }

  /**
   * Recalcul AUTOMATIQUE de toutes les fiches CRM — tous les jours à 03h00 UTC
   * (~04h00 Tunis, hors pics). Garantit que les scores/impayés/risque restent à
   * jour sans intervention (ex. un défaut de paiement acté par le cron dunning
   * apparaît le lendemain). Gaté : CRM activé + kill-switch CRM_AUTO_SYNC_ENABLED
   * (ON par défaut ; mettre à 'false' pour désactiver). Best-effort, non bloquant.
   */
  @Cron('0 3 * * *')
  async dailyAutoSync() {
    if (!this.config.enabled) return;
    if (String(process.env.CRM_AUTO_SYNC_ENABLED ?? 'true').trim().toLowerCase() === 'false') return;
    try {
      const r = await this.syncAll({
        sub: 'system-cron',
        role: 'system',
        email: 'cron@mazadtn',
        fullName: 'CRM auto-sync (cron)',
      });
      this.logger.log(`[CRM][auto-sync] ${r.processed}/${r.total} profils recalculés, ${r.errors} erreur(s)`);
    } catch (e: any) {
      this.logger.error(`[CRM][auto-sync] échec: ${e?.message}`);
    }
  }

  async syncAll(actor: CrmActor) {
    const users: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM mazadtn.users WHERE LOWER(role) IN ('buyer','encherisseur','seller','vendeur','vendor') ORDER BY created_at ASC`,
    );
    let processed = 0;
    let errors = 0;
    for (const u of users) {
      try {
        await this.upsertProfile(u.id);
        processed++;
      } catch (e: any) {
        errors++;
        this.logger.warn(`syncAll: échec user ${u.id}: ${e?.message}`);
      }
    }
    await this.audit('sync_all', actor, 'all', `Sync CRM de masse: ${processed} profils, ${errors} erreurs`, null, {
      processed,
      errors,
      total: users.length,
    });
    return { total: users.length, processed, errors };
  }

  /** Crée/met à jour un profil depuis les agrégats. Préserve les champs manuels. */
  private async upsertProfile(userId: string): Promise<CrmClientProfile> {
    let profile = await this.repo.findOne({ where: { userId } });
    let computed = null as Awaited<ReturnType<CrmScoringService['calculateCrmScores']>> | null;
    try {
      computed = await this.scoring.calculateCrmScores(userId);
    } catch (e: any) {
      this.logger.warn(`upsertProfile: scoring échoué pour ${userId}: ${e?.message}`);
    }

    if (!profile) {
      profile = this.repo.create({ userId, crmReference: await this.generateReference() });
    }

    if (computed) {
      profile.profileType = computed.profileType;
      profile.riskLevel = computed.riskLevel;
      profile.loyaltyScore = computed.loyaltyScore;
      profile.trustScore = computed.trustScore;
      profile.totalBids = computed.totalBids;
      profile.totalWonLots = computed.totalWonLots;
      profile.totalPurchases = String(computed.totalPurchases);
      profile.totalSpent = String(computed.totalSpent);
      profile.totalSales = String(computed.totalSales);
      profile.totalRevenueGenerated = String(computed.totalRevenueGenerated);
      profile.latePaymentsCount = computed.latePaymentsCount;
      profile.disputesCount = computed.disputesCount;
      profile.lastActivityAt = computed.lastActivityAt;
      // Ne pas écraser un statut posé manuellement, ni un blacklist.
      if (!profile.isBlacklisted && !profile.statusManual) profile.customerStatus = computed.customerStatus;
    }
    return this.repo.save(profile);
  }

  // ───────────────────────── Helpers ─────────────────────────
  private rowToClient(r: any) {
    return {
      id: r.id,
      userId: r.user_id,
      crmReference: r.crm_reference,
      profileType: r.profile_type,
      customerStatus: r.customer_status,
      statusManual: r.status_manual,
      riskLevel: r.risk_level,
      loyaltyScore: r.loyalty_score,
      trustScore: r.trust_score,
      totalBids: r.total_bids,
      totalWonLots: r.total_won_lots,
      totalPurchases: r.total_purchases,
      totalSpent: r.total_spent,
      totalSales: r.total_sales,
      totalRevenueGenerated: r.total_revenue_generated,
      latePaymentsCount: r.late_payments_count,
      disputesCount: r.disputes_count,
      isBlacklisted: r.is_blacklisted,
      blacklistReason: r.blacklist_reason,
      tags: r.tags,
      lastActivityAt: r.last_activity_at,
      createdAt: r.created_at,
      identity: {
        name: [r.first_name, r.last_name].filter(Boolean).join(' ') || r.email || '—',
        company: null, // « Société » absent du schéma users — évolutif
        email: r.email || null,
        phone: r.phone_mobile || r.phone || null,
        city: r.city || null,
        role: r.user_role || null,
        registeredAt: r.user_created_at || null,
      },
    };
  }

  private async getOrThrow(id: string): Promise<CrmClientProfile> {
    const profile = await this.repo.findOne({ where: { id } });
    if (!profile) throw new NotFoundException('Profil CRM introuvable.');
    return profile;
  }

  private async generateReference(): Promise<string> {
    for (let i = 0; i < 5; i++) {
      const ref = `CRM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const exists = await this.repo.count({ where: { crmReference: ref } });
      if (!exists) return ref;
    }
    return `CRM-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  }

  /** Journal d'audit — ne bloque jamais le flux. */
  private async audit(action: string, actor: CrmActor, entityId: string, details: string, oldVal?: any, newVal?: any) {
    try {
      await this.activityLogs.create({
        action: `crm_${action}`,
        entity: 'crm',
        entityId,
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
      this.logger.warn(`audit crm_${action} échoué: ${e?.message}`);
    }
  }
}
