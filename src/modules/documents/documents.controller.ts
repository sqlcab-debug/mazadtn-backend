import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Post,
  Delete,
  Param,
  Body,
  Query,
  Req,
  UseGuards,
  OnModuleInit,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { resolveKycRequired } from '../../common/kyc.util';

const ADMIN_ROLES: string[] = [UserRole.ADMIN, UserRole.SUPER_ADMIN];
const IDENTITY_TYPES = ['identity', 'passport'];

@Controller('documents')
@UseGuards(JwtAuthGuard)
export class DocumentsController implements OnModuleInit {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onModuleInit() {
    // Create table if it doesn't exist
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS mazadtn.seller_documents (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id      UUID NOT NULL,
        user_name    VARCHAR(200),
        type         VARCHAR(80)  NOT NULL DEFAULT 'other',
        title        VARCHAR(200) NOT NULL,
        notes        TEXT,
        file_name    VARCHAR(300),
        file_size    BIGINT,
        mime_type    VARCHAR(100),
        url          TEXT,
        status       VARCHAR(20)  NOT NULL DEFAULT 'pending',
        validated_at TIMESTAMPTZ,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // Add status/validated_at columns to existing tables (idempotent)
    await this.dataSource.query(`
      ALTER TABLE mazadtn.seller_documents
        ADD COLUMN IF NOT EXISTS status       VARCHAR(20)  NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS validated_at TIMESTAMPTZ
    `).catch(() => {/* ignore if already exists */});
  }

  private mapRow(r: any) {
    return {
      id:          r.id,
      userId:      r.user_id,
      userName:    r.user_name    || '',
      type:        r.type         || 'other',
      title:       r.title        || '',
      notes:       r.notes        || '',
      fileName:    r.file_name    || '',
      fileSize:    r.file_size    || 0,
      mimeType:    r.mime_type    || '',
      url:         r.url          || '',
      status:      r.status       || 'pending',
      validatedAt: r.validated_at || null,
      createdAt:   r.created_at,
    };
  }

  /** POST /documents — user uploads a document */
  @Post()
  async create(@Req() req: any, @Body() body: any) {
    const userId = req.user.sub;
    const { userName, type, title, notes, fileName, fileSize, mimeType, url } = body;
    if (!title) return { ok: false, error: 'title requis' };

    // Acheteur : un seul document d'identité validé autorisé
    if (IDENTITY_TYPES.includes(type || '')) {
      const existing = await this.dataSource.query(
        `SELECT id, status FROM mazadtn.seller_documents
         WHERE user_id=$1 AND type = ANY($2::text[]) AND status = 'validated'`,
        [userId, IDENTITY_TYPES],
      );
      if (existing.length > 0) {
        throw new BadRequestException(
          "Votre pièce d'identité est déjà validée et ne peut plus être modifiée.",
        );
      }
    }

    const rows = await this.dataSource.query(
      `INSERT INTO mazadtn.seller_documents
         (user_id, user_name, type, title, notes, file_name, file_size, mime_type, url, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending')
       RETURNING *`,
      [userId, userName || '', type || 'other', title, notes || '',
       fileName || '', fileSize || 0, mimeType || '', url || ''],
    );
    return this.mapRow(rows[0]);
  }

  /** GET /documents — admin: all docs; user: own docs only */
  @Get()
  async findAll(@Req() req: any, @Query('userId') userId?: string) {
    const requesterId = req.user.sub;
    const role = String(req.user.role || '').toLowerCase();
    const isAdmin = ADMIN_ROLES.includes(role);

    // Non-admin can only see their own documents
    const targetUserId = isAdmin ? userId : requesterId;

    let rows: any[];
    if (targetUserId) {
      rows = await this.dataSource.query(
        `SELECT * FROM mazadtn.seller_documents WHERE user_id=$1 ORDER BY created_at DESC`,
        [targetUserId],
      );
    } else {
      // Admin without filter → all documents, newest first
      rows = await this.dataSource.query(
        `SELECT * FROM mazadtn.seller_documents ORDER BY created_at DESC`,
      );
    }
    return rows.map((r) => this.mapRow(r));
  }

  /** GET /documents/me — own docs */
  @Get('me')
  async findMine(@Req() req: any) {
    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.seller_documents WHERE user_id=$1 ORDER BY created_at DESC`,
      [req.user.sub],
    );
    return rows.map((r) => this.mapRow(r));
  }

  /**
   * GET /documents/me/identity-status
   * Retourne le statut de la pièce d'identité de l'utilisateur connecté.
   * Utilisé par BidPanel pour bloquer l'enchère si l'identité n'est pas validée.
   */
  @Get('me/identity-status')
  async identityStatus(@Req() req: any) {
    const rows = await this.dataSource.query(
      `SELECT status FROM mazadtn.seller_documents
       WHERE user_id=$1 AND type = ANY($2::text[])
       ORDER BY
         CASE status WHEN 'validated' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
         created_at DESC
       LIMIT 1`,
      [req.user.sub, IDENTITY_TYPES],
    );

    if (!rows.length) {
      return { hasIdentity: false, status: null };
    }
    return { hasIdentity: true, status: rows[0].status };
  }

  /**
   * GET /documents/me/bid-eligibility?lotId=... — résout, pour l'utilisateur
   * connecté et un lot donné, si le KYC est requis (cascade global/vente/catégorie)
   * et son statut d'identité. Utilisé par BidPanel pour afficher le bon message.
   * NB : le blocage réel est appliqué côté serveur dans BidsService.
   */
  @Get('me/bid-eligibility')
  async bidEligibility(@Req() req: any, @Query('lotId') lotId?: string) {
    const idRows = await this.dataSource.query(
      `SELECT status FROM mazadtn.seller_documents
       WHERE user_id=$1 AND type = ANY($2::text[])
       ORDER BY
         CASE status WHEN 'validated' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
         created_at DESC
       LIMIT 1`,
      [req.user.sub, IDENTITY_TYPES],
    );
    const identityStatus = idRows.length ? idRows[0].status : 'none';
    const hasValidatedId = identityStatus === 'validated';

    let kycRequired = false;
    if (lotId) {
      const lotRows = await this.dataSource.query(
        `SELECT sale_id FROM mazadtn.lots WHERE id=$1 LIMIT 1`,
        [lotId],
      );
      if (lotRows.length) {
        const saleId = lotRows[0].sale_id ?? null;
        let saleKycMode: string | null = null;
        if (saleId) {
          const s = await this.dataSource.query(
            `SELECT kyc_mode FROM mazadtn.sales WHERE id=$1 LIMIT 1`,
            [saleId],
          );
          saleKycMode = s?.[0]?.kyc_mode ?? null;
        }
        const settings = await this.dataSource.query(
          `SELECT value FROM mazadtn.app_settings
            WHERE key = 'kyc.required_for_bidding' LIMIT 1`,
        );
        const globalKyc = settings?.[0]?.value === 'true';
        kycRequired = resolveKycRequired({ globalKyc, saleKycMode });
      }
    }
    return { kycRequired, identityStatus, hasValidatedId };
  }

  /**
   * GET /documents/kyc/pending-count — Admin : nombre de pièces d'identité
   * (identity/passport) réellement EN ATTENTE de validation. Utilisé par le
   * widget « KYC en attente » du Centre Opérations. NB : `GET /documents` ne
   * filtre pas par statut → compter la liste comptait TOUS les docs (bug).
   */
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get('kyc/pending-count')
  async kycPendingCount() {
    const rows = await this.dataSource.query(
      `SELECT COUNT(*)::int AS count
         FROM mazadtn.seller_documents
        WHERE type = ANY($1::text[]) AND status = 'pending'`,
      [IDENTITY_TYPES],
    );
    return { count: rows?.[0]?.count ?? 0 };
  }

  /**
   * PATCH /documents/:id/validate — Admin seulement
   * Valide le document : status → 'validated', document verrouillé (immuable).
   */
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id/validate')
  async validate(@Param('id') id: string, @Req() req: any) {
    const role = String(req.user.role || '').toLowerCase();
    if (!ADMIN_ROLES.includes(role)) throw new ForbiddenException('Accès refusé');

    const rows = await this.dataSource.query(
      `UPDATE mazadtn.seller_documents
       SET status='validated', validated_at=NOW()
       WHERE id=$1
       RETURNING *`,
      [id],
    );
    if (!rows.length) throw new BadRequestException('Document introuvable');
    return this.mapRow(rows[0]);
  }

  /**
   * PATCH /documents/:id/reject — Admin seulement
   * Rejette le document : status → 'rejected'.
   */
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id/reject')
  async reject(@Param('id') id: string, @Req() req: any) {
    const role = String(req.user.role || '').toLowerCase();
    if (!ADMIN_ROLES.includes(role)) throw new ForbiddenException('Accès refusé');

    const rows = await this.dataSource.query(
      `UPDATE mazadtn.seller_documents
       SET status='rejected', validated_at=NULL
       WHERE id=$1
       RETURNING *`,
      [id],
    );
    if (!rows.length) throw new BadRequestException('Document introuvable');
    return this.mapRow(rows[0]);
  }

  /**
   * DELETE /documents/:id — propriétaire ou admin.
   * Les documents validés sont IMMUABLES — suppression interdite.
   */
  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: any) {
    const requesterId = req.user.sub;
    const role = String(req.user.role || '').toLowerCase();
    const isAdmin = ADMIN_ROLES.includes(role);

    const rows = await this.dataSource.query(
      `SELECT user_id, status FROM mazadtn.seller_documents WHERE id=$1`,
      [id],
    );
    if (!rows.length) return { ok: false, error: 'Document introuvable' };

    const doc = rows[0];

    // Document validé → immuable, même pour l'admin
    if (doc.status === 'validated') {
      throw new ForbiddenException(
        "Ce document a été validé et ne peut plus être supprimé.",
      );
    }

    if (!isAdmin && doc.user_id !== requesterId) {
      throw new ForbiddenException('Accès refusé');
    }

    await this.dataSource.query(`DELETE FROM mazadtn.seller_documents WHERE id=$1`, [id]);
    return { ok: true };
  }
}
