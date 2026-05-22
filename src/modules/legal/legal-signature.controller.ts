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
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Public } from '../security/decorators/public.decorator';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { LegalSignatureService } from './services/legal-signature.service';
import { CryptoSignatureService } from '../security/services/crypto-signature.service';

@Controller('legal')
export class LegalSignatureController {
  constructor(
    private readonly legalSignatureService: LegalSignatureService,
    private readonly cryptoService: CryptoSignatureService,
  ) {}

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
  async listForSale(@Param('id', new ParseUUIDPipe()) id: string) {
    const rows = await this.legalSignatureService.listForSale(id);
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
  async getOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.legalSignatureService.getById(id);
  }

  @Get('signatures/:id/verify')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.SUPERVISOR,
    UserRole.BAILIFF,
  )
  async verify(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.legalSignatureService.verifyById(id);
  }
}
