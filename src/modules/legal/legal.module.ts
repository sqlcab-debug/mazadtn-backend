import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LegalController } from './legal.controller';
import { LegalService } from './legal.service';
import { BailiffProfileController } from './bailiff-profile.controller';
import { BailiffSalesController } from './bailiff-sales.controller';
import { LegalSignatureController } from './legal-signature.controller';
import { LegalEvidenceController } from './legal-evidence.controller';
import { LegalDocumentRequirementsController } from './legal-document-requirements.controller';
import { LegalReview } from './entities/legal-review.entity';
import { LegalReviewHistory } from './entities/legal-review-history.entity';
import { LegalSignature } from './entities/legal-signature.entity';
import { LegalSignatureService } from './services/legal-signature.service';
import { LegalEvidenceService } from './services/legal-evidence.service';
import { LegalDocumentChecklistService } from './services/legal-document-checklist.service';
import { DocumentChecklistConfig } from './services/document-checklist.config';
import { VersioningModule } from '../versioning/versioning.module';
import { SecurityModule } from '../security/security.module';
import { LegalDocumentsModule } from '../legal-documents/legal-documents.module';
import { BailiffBillingModule } from '../bailiff-billing/bailiff-billing.module';
import { PricingModule } from '../pricing/pricing.module';
import { FinancialSettlementModule } from '../financial-settlement/financial-settlement.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      LegalReview,
      LegalReviewHistory,
      LegalSignature, // PHASE 5B : signatures Ed25519
    ]),
    VersioningModule,       // PHASE 3D : snapshot immutable lors de supervisorPublish
    SecurityModule,         // PHASE 5A : MfaEnforcementGuard / PHASE 5B : CryptoSignatureService
    LegalDocumentsModule,   // Sprint legal-documents : génération PV fire-and-forget
    BailiffBillingModule,   // Sprint Facturation Huissier : honoraires fire-and-forget (gated)
    PricingModule,          // Sprint A : CommissionEngineService (snapshot publication)
    FinancialSettlementModule, // F0.1 : verrou des termes financiers à la publication huissier (gaté OFF)
  ],
  controllers: [
    LegalController,
    BailiffProfileController,
    BailiffSalesController, // Mes ventes et lots + checklist documentaire (ÉTAPE 3A, flags OFF)
    LegalSignatureController, // PHASE 5B : public-key + verify endpoints
    LegalEvidenceController,  // PHASE 5D : ZIP export contentieux
    LegalDocumentRequirementsController, // ÉTAPE 3A : admin référentiel (ADMIN/SUPER_ADMIN, non déployé UI)
  ],
  providers: [
    LegalService,
    LegalSignatureService,
    LegalEvidenceService,
    DocumentChecklistConfig, // ÉTAPE 3A : double flag checklist/blocage (OFF par défaut)
    LegalDocumentChecklistService, // ÉTAPE 3A : moteur checklist documentaire
  ],
  exports: [LegalService, LegalSignatureService, LegalEvidenceService, LegalDocumentChecklistService],
})
export class LegalModule {}
