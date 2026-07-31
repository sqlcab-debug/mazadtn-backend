import {
  Controller, Get, Post, Patch, Param, Body, Req, UseGuards, ParseUUIDPipe, HttpCode,
} from '@nestjs/common';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { MfaEnforcementGuard } from '../security/guards/mfa-enforcement.guard';
import { BankingCenterEnabledGuard } from './banking-center-enabled.guard';
import { BankingConfigurationService, BankingActor } from './banking-configuration.service';
import {
  UpsertBankingConfigurationDto, UpdateBankingConfigurationDto,
  ActivateBankingConfigurationDto, PreviewBankingConfigurationDto,
  DeleteBankingConfigurationDto, RestoreBankingConfigurationDto,
} from './dto/banking-configuration.dto';
import {
  previewWinnerEmailHtml, winnerEmailPlainText, demoBankingEmailData,
  winnerEmailBilingualHtml, winnerEmailBilingualText,
} from './banking-email-payload.builder';

/**
 * BANKING CONFIGURATION CENTER — Endpoints ADMIN. Protégés par JwtAuthGuard (global) + RolesGuard.
 * Route prefix /api/admin/banking-configurations. Gaté par BANKING_CONFIG_CENTER_ENABLED (404 si OFF).
 * Aucune modification de l'auth/MFA admin existante ; MFA opt-in sur les mutations (comme le billing).
 */
@Controller('admin/banking-configurations')
@UseGuards(RolesGuard, BankingCenterEnabledGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class BankingConfigurationAdminController {
  constructor(private readonly svc: BankingConfigurationService) {}

  private actor(req: any): BankingActor {
    const u = req?.user || {};
    return {
      userId: u.sub ?? u.id ?? null,
      role: u.role ?? null,
      ip: req?.ip ?? req?.headers?.['x-forwarded-for'] ?? null,
      userAgent: req?.headers?.['user-agent'] ?? null,
      correlationId: req?.headers?.['x-correlation-id'] ?? null,
    };
  }

  @Get()
  list() {
    return this.svc.list();
  }

  @Get('active')
  getActive() {
    return this.svc.getActive();
  }

  /** Corbeille : configurations supprimées logiquement (IBAN/BIC masqués). */
  @Get('deleted')
  listDeleted() {
    return this.svc.listDeleted();
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getById(id, false);
  }

  @Get(':id/audit')
  audit(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getAudit(id);
  }

  @Post()
  @UseGuards(MfaEnforcementGuard)
  create(@Body() dto: UpsertBankingConfigurationDto, @Req() req: any) {
    return this.svc.create(this.toEntity(dto), this.actor(req));
  }

  @Patch(':id')
  @UseGuards(MfaEnforcementGuard)
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBankingConfigurationDto, @Req() req: any) {
    return this.svc.update(id, this.toEntity(dto), dto.version, this.actor(req));
  }

  @Post(':id/activate')
  @HttpCode(200)
  @UseGuards(MfaEnforcementGuard)
  activate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ActivateBankingConfigurationDto, @Req() req: any) {
    return this.svc.activate(id, dto.reason, this.actor(req));
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @UseGuards(MfaEnforcementGuard)
  deactivate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ActivateBankingConfigurationDto, @Req() req: any) {
    return this.svc.deactivate(id, dto.reason, this.actor(req));
  }

  @Post(':id/archive')
  @HttpCode(200)
  @UseGuards(MfaEnforcementGuard)
  archive(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ActivateBankingConfigurationDto, @Req() req: any) {
    return this.svc.archive(id, dto.reason, this.actor(req));
  }

  /** Suppression LOGIQUE (corbeille) — réservée SUPER_ADMIN + MFA + confirmation forte. Jamais de DELETE physique. */
  @Post(':id/delete')
  @HttpCode(200)
  @Roles(UserRole.SUPER_ADMIN)
  @UseGuards(MfaEnforcementGuard)
  softDelete(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DeleteBankingConfigurationDto, @Req() req: any) {
    return this.svc.softDelete(id, dto.reason, dto.confirmation, dto.version, this.actor(req));
  }

  /** Restauration depuis la corbeille → DRAFT. Réservée SUPER_ADMIN + MFA. */
  @Post(':id/restore')
  @HttpCode(200)
  @Roles(UserRole.SUPER_ADMIN)
  @UseGuards(MfaEnforcementGuard)
  restore(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RestoreBankingConfigurationDto, @Req() req: any) {
    return this.svc.restore(id, dto.reason, this.actor(req));
  }

  /** Prévisualisation avec DONNÉES DEMO uniquement (aucun envoi réel, aucune vraie adresse). */
  @Post(':id/preview')
  @HttpCode(200)
  async preview(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PreviewBankingConfigurationDto, @Req() req: any) {
    const cfg: any = await this.svc.getById(id, false);
    await this.svc.recordPreview(id, this.actor(req));
    const demo = demoBankingEmailData({
      beneficiaryName: cfg.beneficiaryName,
      bankName: cfg.bankName,
      bankBranch: cfg.bankBranch,
      iban: cfg.iban,
      bicSwift: cfg.bicSwift,
      bankAddress: cfg.bankAddress,
      currency: cfg.currencyCode,
      accountingEmail: cfg.accountingEmail,
      accountingPhone: cfg.accountingPhone,
      paymentInstructions: cfg.paymentInstructions,
      proofUploadInstructions: cfg.proofUploadInstructions,
      accountReference: cfg.accountReferenceExample || undefined,
    });
    return {
      demo: true,
      format: dto.format ?? 'html',
      html: previewWinnerEmailHtml(demo),
      text: winnerEmailPlainText(demo),
      htmlBilingual: winnerEmailBilingualHtml(demo),
      textBilingual: winnerEmailBilingualText(demo),
    };
  }

  private toEntity(dto: UpsertBankingConfigurationDto): any {
    const out: any = { ...dto };
    if ((dto as any).version !== undefined) delete out.version;
    if (dto.validFrom) out.validFrom = new Date(dto.validFrom);
    if (dto.validUntil) out.validUntil = new Date(dto.validUntil);
    return out;
  }
}
