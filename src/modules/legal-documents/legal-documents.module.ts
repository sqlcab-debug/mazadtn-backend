/**
 * LegalDocumentsModule
 * (Sprint legal-documents 2026-05-26)
 *
 * Module autonome pour les Procès-Verbaux Numériques d'Huissier.
 *
 * Dépendances :
 *  - TypeOrmModule.forFeature([LegalDocument]) — entité append-only
 *  - SecurityModule — CryptoSignatureService (Ed25519) pour DocumentSignatureService
 *
 * Exports :
 *  - LegalDocumentService — pour fire-and-forget depuis LegalModule et CancellationsModule
 *    (Phase 7 : LegalModule + CancellationsModule importeront ce module)
 *
 * SAFE MODE :
 *  - Aucune importation de LegalModule (évite dépendance circulaire)
 *  - DataSource injecté directement (queries SQL directes pour legal_signatures)
 *  - synchronize: false imposé globalement dans app.module.ts
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LegalDocument } from './entities/legal-document.entity';
import { LegalDocumentService } from './services/legal-document.service';
import { QrCodeService } from './services/qr-code.service';
import { PdfGenerationService } from './services/pdf-generation.service';
import { DocumentSignatureService } from './services/document-signature.service';
import { ImmutableArchiveService } from './services/immutable-archive.service';
import { LegalProofChainService } from './services/legal-proof-chain.service';
import { LegalDocumentsController } from './legal-documents.controller';
import { LegalDocumentsConfigService } from './services/legal-documents-config.service';
import { SecurityModule } from '../security/security.module';
// F0.2 — Settlement comme source officielle des PV
import { SettlementPvService } from './services/settlement-pv.service';
import { PvAuditTrail } from './entities/pv-audit-trail.entity';
import { FinancialSettlement } from '../financial-settlement/entities/financial-settlement.entity';
import { FinancialSettlementModule } from '../financial-settlement/financial-settlement.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([LegalDocument, PvAuditTrail, FinancialSettlement]),
    SecurityModule, // CryptoSignatureService (Ed25519) pour DocumentSignatureService
    FinancialSettlementModule, // F0.2 : config + settlement (gaté FINANCIAL_SETTLEMENT_ENGINE_ENABLED)
  ],
  controllers: [LegalDocumentsController],
  providers: [
    LegalDocumentsConfigService,  // Feature flags (Phase 5)
    LegalDocumentService,
    QrCodeService,
    PdfGenerationService,
    DocumentSignatureService,
    ImmutableArchiveService,
    LegalProofChainService,
    SettlementPvService,          // F0.2 : bloc financier + pv_hash + audit
  ],
  exports: [
    LegalDocumentService,         // Fire-and-forget depuis LegalModule (Phase 7)
    LegalDocumentsConfigService,  // Pour vérification flags depuis services externes
    SettlementPvService,
  ],
})
export class LegalDocumentsModule {}
