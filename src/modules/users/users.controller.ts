import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { CgvService } from '../cgv/cgv.service';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { Public } from '../security/decorators/public.decorator';

@Controller('users')
export class UsersController {

  constructor(
    private readonly usersService: UsersService,
    private readonly cgvService: CgvService,
    private readonly activityLogsService: ActivityLogsService,
  ) {}

  /**
   * GET /users/sellers — liste des vendeurs publique (homepage, catalogue).
   * Retourne uniquement les champs non-sensibles.
   */
  @Public()
  @Get('sellers')
  async findSellers() {
    return this.usersService.findSellers();
  }

  /** GET /users/me — profil de l'utilisateur connecté */
  @UseGuards(JwtAuthGuard)
  @Get('me')
  async getMe(@Req() req: any) {
    const userId = req.user?.sub || req.user?.id;
    const user = await this.usersService.findById(userId);
    if (!user) return null;
    return this.mapUserProfile(user);
  }

  /** POST /users/me/request-phone-verification */
  @UseGuards(JwtAuthGuard)
  @Post('me/request-phone-verification')
  async requestPhoneVerification(@Req() req: any) {
    const userId = req.user?.sub || req.user?.id;
    return this.usersService.requestPhoneVerification(userId);
  }

  /** POST /users/me/verify-phone */
  @UseGuards(JwtAuthGuard)
  @Post('me/verify-phone')
  async verifyPhone(@Req() req: any, @Body() body: { code: string }) {
    const userId = req.user?.sub || req.user?.id;
    return this.usersService.verifyPhoneCode(userId, body?.code || '');
  }

  /** PUT /users/profile */
  @UseGuards(JwtAuthGuard)
  @Put('profile')
  async updateProfile(@Req() req: any, @Body() body: any) {
    const userId = req.user?.sub || req.user?.id;
    const user = await this.usersService.updateProfile(userId, {
      firstName: body.first_name ?? body.firstName,
      lastName: body.last_name ?? body.lastName,
      civility: body.civility,
      phoneMobile: body.phone_mobile ?? body.phoneMobile,
      phoneLandline: body.phone_landline ?? body.phoneLandline,
      postalAddress: body.postal_address ?? body.postalAddress,
      postalCode: body.postal_code ?? body.postalCode,
      city: body.city,
      country: body.country,
      password: body.password,
      // F-AUTH-PWD (audit sécurité 2026-11-16) : mot de passe actuel requis pour tout changement.
      currentPassword: body.current_password ?? body.currentPassword,
      // PHASE 7 — préférence linguistique de l'acheteur (additif, rétro-compatible).
      languageCode: body.languageCode ?? body.language_code,
    });
    return this.mapUserProfile(user);
  }

  private mapUserProfile(user: any) {
    return {
      id: user.id,
      email: user.email,
      role: String(user.role),
      status: String(user.status),
      civility: user.civility || null,
      first_name: user.firstName || null,
      last_name: user.lastName || null,
      full_name: [user.firstName, user.lastName].filter(Boolean).join(' ').trim(),
      phone: user.phone || user.phoneMobile || null,
      phone_mobile: user.phoneMobile || user.phone || null,
      phone_landline: user.phoneLandline || null,
      postal_address: user.postalAddress || null,
      postal_code: user.postalCode || null,
      city: user.city || null,
      country: user.country || 'Tunisie',
      language_code: user.languageCode || null,
      is_email_verified: user.isEmailVerified,
      is_phone_verified: user.isPhoneVerified,
      last_login_at: user.lastLoginAt || null,
      created_at: user.createdAt,
      updated_at: user.updatedAt || null,
    };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post()
  async create(@Body() body: any) {
    const user = await this.usersService.create({
      email: body.email,
      password: body.password,
      firstName: body.firstName ?? body.first_name,
      lastName: body.lastName ?? body.last_name,
      role: body.role,
      status: body.status,
    });

    return {
      id: user.id,
      email: user.email,
      role: String(user.role),
      status: String(user.status),
      first_name: user.firstName || null,
      last_name: user.lastName || null,
      full_name: [user.firstName, user.lastName].filter(Boolean).join(' ').trim(),
      created_at: user.createdAt,
    };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Get()
  async findAll() {
    const users = await this.usersService.findAll();

    const userIds = users.map(u => u.id);
    const cgvMap = await this.cgvService.getUserAcceptances(userIds);

    return users.map((u) => {
      const acceptances = cgvMap.get(u.id) || [];
      const hasAccepted = acceptances.length > 0;
      const latestAcceptance = acceptances.sort(
        (a, b) => new Date(b.acceptedAt).getTime() - new Date(a.acceptedAt).getTime()
      )[0] || null;

      return {
        id: u.id,
        email: u.email,
        role: String(u.role),
        status: String(u.status),
        first_name: u.firstName || null,
        last_name: u.lastName || null,
        full_name: [u.firstName, u.lastName].filter(Boolean).join(' ').trim(),
        phone: u.phone || null,
        phone_mobile: u.phoneMobile || null,
        language_code: u.languageCode || null,
        is_email_verified: u.isEmailVerified,
        is_phone_verified: u.isPhoneVerified,
        last_login_at: u.lastLoginAt || null,
        last_seen_at: u.lastSeenAt || null,
        created_at: u.createdAt,
        updated_at: u.updatedAt || null,
        has_accepted_terms: hasAccepted,
        cgv_accepted_at: latestAcceptance ? latestAcceptance.acceptedAt : null,
      };
    });
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id')
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: any,
  ) {
    const user = await this.usersService.update(id, {
      firstName: body.firstName ?? body.first_name,
      lastName: body.lastName ?? body.last_name,
      phone: body.phone,
      languageCode: body.languageCode ?? body.language_code,
      status: body.status,
      role: body.role,
      password: body.password,
      isEmailVerified: body.isEmailVerified ?? body.is_email_verified,
      isPhoneVerified: body.isPhoneVerified ?? body.is_phone_verified,
    });

    return {
      id: user.id,
      email: user.email,
      role: String(user.role),
      status: String(user.status),
      first_name: user.firstName || null,
      last_name: user.lastName || null,
      full_name: [user.firstName, user.lastName].filter(Boolean).join(' ').trim(),
      phone: user.phone || null,
      language_code: user.languageCode || null,
      is_email_verified: user.isEmailVerified,
      is_phone_verified: user.isPhoneVerified,
      last_login_at: user.lastLoginAt || null,
      created_at: user.createdAt,
      updated_at: user.updatedAt || null,
    };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id/status')
  async updateStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { status: string },
    @Req() req: any,
  ) {
    const result = await this.update(id, { status: body?.status });
    this.activityLogsService.create({
      action: 'USER_STATUS_CHANGED',
      entity: 'User',
      entityId: id,
      userEmail: req.user?.email || '',
      userName: req.user?.full_name || req.user?.email || '',
      details: `Statut changé à "${body?.status}" par admin`,
      metadata: { targetUserId: id, newStatus: body?.status, adminId: req.user?.sub },
    }).catch(() => {});
    return result;
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':id/role')
  async updateRole(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { role: string },
    @Req() req: any,
  ) {
    const result = await this.update(id, { role: body?.role });
    this.activityLogsService.create({
      action: 'USER_ROLE_CHANGED',
      entity: 'User',
      entityId: id,
      userEmail: req.user?.email || '',
      userName: req.user?.full_name || req.user?.email || '',
      details: `Rôle changé à "${body?.role}" par admin`,
      metadata: { targetUserId: id, newRole: body?.role, adminId: req.user?.sub },
    }).catch(() => {});
    return result;
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Delete(':id')
  async remove(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: any) {
    this.activityLogsService.create({
      action: 'USER_DELETED',
      entity: 'User',
      entityId: id,
      userEmail: req.user?.email || '',
      userName: req.user?.full_name || req.user?.email || '',
      details: `Compte utilisateur supprimé par admin`,
      metadata: { targetUserId: id, adminId: req.user?.sub },
    }).catch(() => {});
    return this.usersService.remove(id);
  }
}
