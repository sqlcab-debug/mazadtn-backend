/**
 * LegalSignatureController (PHASE 5B — sprint hardening 2026-05-22)
 *
 * Expose les signatures juridiques pour audit / preuve / vérification offline.
 *
 *  - GET /api/legal/signatures/public-key            (PUBLIC, sans auth)
 *      → PEM Ed25519 + fingerprint pour vérification offline tribunal
 *
 *  - GET /api/legal/sales/:id/signatures             (auth, admin/superv/bailiff)
 *      → toutes les signatures liées à une vente (chronologique)
 *
 *  - GET /api/legal/signatures/:id                   (auth)
 *      → détail d'une signature (payload_canonical, signature base64, etc.)
 *
 *  - GET /api/legal/signatures/:id/verify            (auth)
 *      → re-vérifie la signature et retourne { valid, reason? }
 */
import {
  Controller,
  Get,
  Logger,
  Param,
  ParseUUIDPipe,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Public } from '../security/decorators/public.decorator';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { LegalSignatureService } from './services/legal-signature.service';
import { CryptoSignatureService } from '../security/services/crypto-signature.service';

@Controller('legal')
export class LegalSignatureController {
  private readonly logger = new Logger(LegalSignatureController.name);

  constructor(
    private readonly legalSignatureService: LegalSignatureService,
    private readonly cryptoService: CryptoSignatureService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * P17-FIX (2026-05-25) : trace les accès aux données sensibles (ISO 27001 A.12.4).
   * Fire-and-forget — ne bloque pas, ne crash pas si la table n'est pas accessible.
   */
  private traceAccess(args: {
    action: string;
    entityId: string;
    actorId: string | null;
    actorRole: string | null;
    details: string;
  }): void {
    this.dataSource
      .query(
        `INSERT INTO mazadtn.activity_logs
           (id, action, entity, entity_id, user_name, details, created_at)
         VALUES
           (gen_random_uuid(), $1, 'sale', $2, $3, $4, NOW())`,
        [
          args.action,
          args.entityId,
          args.actorId ? `[${args.actorRole}] ${args.actorId}` : null,
          args.details,
        ],
      )
      .catch((err: any) =>
        this.logger.warn(`[P17] trace_access failed: ${err?.message}`),
      );
  }

  /**
   * GET /api/legal/signatures/public-key
   *
   * Endpoint PUBLIC (@Public) — JwtAuthGuard est global (deny by default),
   * il faut donc explicitement opt-out pour autoriser un tribunal externe à
   * récupérer la clé sans authentification.
   */
  @Public()
  @Get('signatures/public-key')
  getPublicKey() {
    return {
      publicKeyPem: this.cryptoService.getPublicKeyPem(),
      fingerprint: this.cryptoService.getPublicKeyFingerprint(),
      algorithm: 'ed25519',
      ephemeral: this.cryptoService.isEphemeral(),
    };
  }

  @Get('sales/:id/signatures')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  async listForSale(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: any,
  ) {
    const u = req?.user || {};
    const rows = await this.legalSignatureService.listForSale(id);
    // P17-FIX : traçabilité accès signatures (données sensibles crypto)
    this.traceAccess({
      action: 'legal_signatures_list_access',
      entityId: id,
      actorId: u.id || u.sub || null,
      actorRole: String(u.role || ''),
      details: `Lecture liste signatures sale=${id} (${rows.length} sig.)`,
    });
    return rows.map((r) => ({
      id: r.id,
      resourceType: r.resourceType,
      resourceId: r.resourceId,
      saleId: r.saleId,
      signedByUserId: r.signedByUserId,
      signedByRole: r.signedByRole,
      payloadHash: r.payloadHash,
      algorithm: r.algorithm,
      publicKeyFingerprint: r.publicKeyFingerprint,
      signedAt: r.signedAt,
      metadata: r.metadata,
      // Pas de payload_canonical ni signature dans la liste — trop volumineux,
      // récupérable via GET /signatures/:id
    }));
  }

  @Get('signatures/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  async getOne(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: any,
  ) {
    const u = req?.user || {};
    const row = await this.legalSignatureService.getById(id);
    // P17-FIX : traçabilité accès signature individuelle (payload_canonical inclus)
    this.traceAccess({
      action: 'legal_signature_detail_access',
      entityId: row.saleId || id,
      actorId: u.id || u.sub || null,
      actorRole: String(u.role || ''),
      details: `Lecture signature détail sig=${id} sale=${row.saleId || 'N/A'}`,
    });
    return row;
  }

  @Get('signatures/:id/verify')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  async verify(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: any,
  ) {
    const u = req?.user || {};
    const result = await this.legalSignatureService.verifyById(id);
    // P17-FIX : traçabilité vérification signature (opération d'audit sensible)
    this.traceAccess({
      action: 'legal_signature_verify_access',
      entityId: id,
      actorId: u.id || u.sub || null,
      actorRole: String(u.role || ''),
      details: `Vérification signature sig=${id} valid=${result.valid}`,
    });
    return result;
  }
}
