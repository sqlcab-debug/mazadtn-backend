import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  OnModuleInit,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { Public } from '../security/decorators/public.decorator';

const EXTRA_COLS = `
  ADD COLUMN IF NOT EXISTS logo_url        VARCHAR(600),
  ADD COLUMN IF NOT EXISTS company_name    VARCHAR(200),
  ADD COLUMN IF NOT EXISTS tax_id          VARCHAR(60),
  ADD COLUMN IF NOT EXISTS activity        VARCHAR(300),
  ADD COLUMN IF NOT EXISTS address         TEXT,
  ADD COLUMN IF NOT EXISTS manager_first_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS manager_last_name  VARCHAR(120),
  ADD COLUMN IF NOT EXISTS tax_card_url    VARCHAR(600),
  ADD COLUMN IF NOT EXISTS start_date      VARCHAR(20)
`;

@Controller('sellers')
export class SellersController implements OnModuleInit {
  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    try {
      await this.dataSource.query(
        `ALTER TABLE mazadtn.sellers ${EXTRA_COLS}`,
      );
    } catch (_) {
      // columns already exist or table missing — safe to ignore
    }
  }

  private mapRow(row: any) {
    return {
      id: row.id,
      userId: row.user_id ?? null,
      name: row.display_name || row.name || row.company_name || row.email || 'Vendeur',
      companyName: row.company_name || null,
      taxId: row.tax_id || null,
      activity: row.activity || null,
      address: row.address || null,
      managerFirstName: row.manager_first_name || null,
      managerLastName: row.manager_last_name || null,
      logoUrl: row.logo_url || null,
      taxCardUrl: row.tax_card_url || null,
      startDate: row.start_date || null,
      sellerType: row.seller_type || null,
    };
  }

  /**
   * Public endpoint — non-sensitive seller data for the homepage.
   * Returns only: id, companyName, logoUrl.
   */
  @Public()
  @Get('public')
  async getPublicSellers() {
    // Masque les comptes de TEST / DÉMO / PILOTE du site public (barre vendeurs).
    // Ex. « PILOT-SELLER-01/02 », « F0.8I Test Seller », « Demo Huissier ».
    // L'endpoint admin (GET /sellers) continue de tout afficher pour la gestion.
    const rows = await this.dataSource.query(
      `SELECT s.id, s.company_name, s.logo_url
       FROM mazadtn.sellers s
       WHERE (s.logo_url IS NOT NULL OR s.company_name IS NOT NULL)
         AND COALESCE(s.company_name, '') !~* '(test|demo|pilot|sample|huissier|f0\\.|lot-)'
       ORDER BY s.created_at DESC`,
    );
    return (rows || []).map((r: any) => ({
      id: r.id,
      companyName: r.company_name || null,
      logoUrl: r.logo_url || null,
      name: r.company_name || 'Vendeur',
    }));
  }

  /** Liste des vendeurs — admin + superviseur/huissier (pour assigner un vendeur à un lot) */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Get()
  async getSellers() {
    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.sellers ORDER BY created_at DESC`,
    );
    return (rows || []).map((r: any) => this.mapRow(r));
  }

  /** Profil vendeur par userId — propriétaire ou admin */
  @UseGuards(JwtAuthGuard)
  @Get('by-user/:userId')
  async getByUser(@Param('userId') userId: string, @Req() req: any) {
    const currentUserId = String(req.user?.sub || req.user?.id || '');
    const currentRole = String(req.user?.role || '').toLowerCase();
    const isAdmin = ['admin', 'super_admin'].includes(currentRole);

    if (!isAdmin && currentUserId !== userId) {
      throw new ForbiddenException('Accès refusé');
    }

    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.sellers WHERE user_id = $1 LIMIT 1`,
      [userId],
    );
    if (!rows?.length) return null;
    return this.mapRow(rows[0]);
  }

  /** Détail vendeur par id — admin + superviseur/huissier (lecture) */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.SUPERVISOR, UserRole.BAILIFF)
  @Get(':id')
  async getOne(@Param('id') id: string) {
    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.sellers WHERE id = $1`,
      [id],
    );
    if (!rows?.length) return null;
    return this.mapRow(rows[0]);
  }

  /** Mise à jour profil vendeur par userId — propriétaire ou admin */
  @UseGuards(JwtAuthGuard)
  @Patch('by-user/:userId')
  async updateByUser(
    @Param('userId') userId: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const currentUserId = String(req.user?.sub || req.user?.id || '');
    const currentRole = String(req.user?.role || '').toLowerCase();
    const isAdmin = ['admin', 'super_admin'].includes(currentRole);

    if (!isAdmin && currentUserId !== userId) {
      throw new ForbiddenException('Vous ne pouvez modifier que votre propre profil vendeur');
    }

    let rows = await this.dataSource.query(
      `SELECT id FROM mazadtn.sellers WHERE user_id = $1 LIMIT 1`,
      [userId],
    );
    if (!rows?.length) {
      const inserted = await this.dataSource.query(
        `INSERT INTO mazadtn.sellers (user_id, created_at, updated_at)
         VALUES ($1, NOW(), NOW()) RETURNING id`,
        [userId],
      );
      rows = inserted;
    }
    if (!rows?.length) return { ok: false, error: 'Impossible de créer le profil vendeur' };
    return this.applyUpdate(rows[0].id, body);
  }

  /** Mise à jour vendeur par id — admin uniquement */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: any) {
    return this.applyUpdate(id, body);
  }

  private async applyUpdate(id: string, body: any) {
    const fieldMap: Record<string, string> = {
      logoUrl: 'logo_url',
      companyName: 'company_name',
      taxId: 'tax_id',
      activity: 'activity',
      address: 'address',
      managerFirstName: 'manager_first_name',
      managerLastName: 'manager_last_name',
      taxCardUrl: 'tax_card_url',
      startDate: 'start_date',
    };

    const sets: string[] = [];
    const values: any[] = [];
    let idx = 1;

    for (const [jsKey, colName] of Object.entries(fieldMap)) {
      if (body[jsKey] !== undefined) {
        sets.push(`${colName} = $${idx++}`);
        values.push(body[jsKey] ?? null);
      }
    }

    if (sets.length === 0) return { ok: true };

    values.push(id);
    await this.dataSource.query(
      `UPDATE mazadtn.sellers SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${idx}`,
      values,
    );

    const rows = await this.dataSource.query(
      `SELECT * FROM mazadtn.sellers WHERE id = $1`,
      [id],
    );
    return rows?.length ? this.mapRow(rows[0]) : { ok: true };
  }
}
