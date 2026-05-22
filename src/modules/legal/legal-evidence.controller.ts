/**
 * LegalEvidenceController (PHASE 5D — sprint hardening 2026-05-22)
 *
 * Expose l'export contentieux ZIP pour une vente.
 *
 *   GET /api/legal/sales/:id/evidence-package
 *     → ZIP streamé contenant snapshots + signatures + audit + clé publique
 *     → Rôles : admin, super_admin, supervisor, bailiff
 *
 * L'endpoint est journalisé : qui a exporté, quand, pour quelle vente
 * (cf. SecurityAuditService — TODO si on souhaite tracer dans audit_logs).
 */
import {
  Controller,
  Get,
  Logger,
  Param,
  ParseUUIDPipe,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response, Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { LegalEvidenceService } from './services/legal-evidence.service';

@Controller('legal')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LegalEvidenceController {
  private readonly logger = new Logger(LegalEvidenceController.name);

  constructor(private readonly evidenceService: LegalEvidenceService) {}

  @Get('sales/:id/evidence-package')
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  async exportEvidencePackage(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const user: any = (req as any).user || {};
    const actor = {
      id: user.id || user.sub,
      sub: user.sub || user.id,
      role: String(user.role || '').toLowerCase(),
    };

    const pkg = await this.evidenceService.buildEvidencePackage({
      saleId: id,
      actor,
    });

    this.logger.log(
      `[5D] Evidence package: sale=${pkg.meta.saleId} exporter=${actor.id} role=${actor.role} ` +
        `chainValid=${pkg.meta.chainValid} versions=${pkg.meta.versionsCount} sigs=${pkg.meta.signaturesCount}`,
    );

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${pkg.filename}"`,
    );
    // En-têtes utiles pour exfiltration d'intégrité (visibles sans extraire le zip)
    res.setHeader('X-Evidence-Sale-Id', pkg.meta.saleId);
    res.setHeader('X-Evidence-Exported-At', pkg.meta.exportedAt);
    res.setHeader('X-Evidence-Chain-Valid', String(pkg.meta.chainValid));
    res.setHeader('X-Evidence-Versions', String(pkg.meta.versionsCount));
    res.setHeader('X-Evidence-Signatures', String(pkg.meta.signaturesCount));

    pkg.stream.pipe(res);
  }
}
