import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LegalController } from './legal.controller';
import { LegalService } from './legal.service';
import { BailiffProfileController } from './bailiff-profile.controller';
import { LegalSignatureController } from './legal-signature.controller';
import { LegalEvidenceController } from './legal-evidence.controller';
import { LegalReview } from './entities/legal-review.entity';
import { LegalReviewHistory } from './entities/legal-review-history.entity';
import { LegalSignature } from './entities/legal-signature.entity';
import { LegalSignatureService } from './services/legal-signature.service';
import { LegalEvidenceService } from './services/legal-evidence.service';
import { VersioningModule } from '../versioning/versioning.module';
import { SecurityModule } from '../security/security.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      LegalReview,
      LegalReviewHistory,
      LegalSignature, // PHASE 5B : signatures Ed25519
    ]),
    VersioningModule, // PHASE 3D : snapshot immutable lors de supervisorPublish
    SecurityModule,   // PHASE 5A : MfaEnforcementGuard / PHASE 5B : CryptoSignatureService
  ],
  controllers: [
    LegalController,
    BailiffProfileController,
    LegalSignatureController, // PHASE 5B : public-key + verify endpoints
    LegalEvidenceController,  // PHASE 5D : ZIP export contentieux
  ],
  providers: [LegalService, LegalSignatureService, LegalEvidenceService],
  exports: [LegalService, LegalSignatureService, LegalEvidenceService],
})
export class LegalModule {}
