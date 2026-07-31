/**
 * VersioningController (PHASE 4 — sprint hardening 2026-05-22)
 *
 * Expose les snapshots immutables d'une vente / lot et permet la
 * vérification d'intégrité de la chaîne de hash.
 *
 * Endpoints :
 *   GET /sales/:id/versions        — liste les versions d'une vente (admin/sup/bailiff)
 *   GET /sales/:id/verify-chain    — vérifie l'intégrité (preuve juridique)
 *   GET /lots/:id/versions         — liste les versions d'un lot
 *
 * Accessible aux rôles qui peuvent voir la vente :
 *   ADMIN / SUPER_ADMIN / SUPERVISOR / BAILIFF.
 */
import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { VersioningService } from './versioning.service';
import { SaleVersion } from './entities/sale-version.entity';
import { LotVersion } from './entities/lot-version.entity';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.SUPERVISOR,
  UserRole.BAILIFF,
)
export class VersioningController {
  constructor(
    private readonly versioningService: VersioningService,
    @InjectRepository(SaleVersion)
    private readonly saleVersionRepo: Repository<SaleVersion>,
    @InjectRepository(LotVersion)
    private readonly lotVersionRepo: Repository<LotVersion>,
  ) {}

  /**
   * GET /sales/:id/versions — historique complet des snapshots d'une vente.
   * Triés version_no ASC (plus ancien en premier). Inclut le payload complet,
   * les hashes, et les métadonnées (actor, reason, event_type).
   */
  @Get('sales/:id/versions')
  async listSaleVersions(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<any[]> {
    const versions = await this.saleVersionRepo.find({
      where: { entityId: id },
      order: { versionNo: 'ASC' },
    });
    return versions.map((v) => ({
      id: v.id,
      versionNo: v.versionNo,
      eventType: v.eventType,
      actorId: v.actorId,
      actorRole: v.actorRole,
      reason: v.reason,
      payloadHash: v.payloadHash,
      previousHash: v.previousHash,
      currentHash: v.currentHash,
      payload: v.payload,
      metadata: v.metadata,
      createdAtUtc: v.createdAtUtc,
    }));
  }

  /**
   * GET /sales/:id/verify-chain — vérifie l'intégrité de la chaîne de hash.
   * Retourne { valid: true, versions: N } si tout est OK, sinon le point
   * de cassure avec hashes expected vs actual. Sert de preuve juridique
   * pour démontrer la non-altération.
   */
  @Get('sales/:id/verify-chain')
  async verifySaleChain(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<any> {
    return this.versioningService.verifySaleChain(id);
  }

  /**
   * GET /lots/:id/versions — historique des snapshots d'un lot.
   */
  @Get('lots/:id/versions')
  async listLotVersions(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<any[]> {
    const versions = await this.lotVersionRepo.find({
      where: { entityId: id },
      order: { versionNo: 'ASC' },
    });
    return versions.map((v) => ({
      id: v.id,
      versionNo: v.versionNo,
      saleId: v.saleId,
      eventType: v.eventType,
      actorId: v.actorId,
      actorRole: v.actorRole,
      reason: v.reason,
      payloadHash: v.payloadHash,
      previousHash: v.previousHash,
      currentHash: v.currentHash,
      payload: v.payload,
      metadata: v.metadata,
      createdAtUtc: v.createdAtUtc,
    }));
  }
}
