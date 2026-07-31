import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BailiffOffice } from './entities/bailiff-office.entity';
import { CancellationRequest } from './entities/cancellation-request.entity';
import { CancellationsService } from './cancellations.service';
import { AdminCancellationsController } from './controllers/admin-cancellations.controller';
import { BailiffCancellationsController } from './controllers/bailiff-cancellations.controller';
import { BailiffGuard } from './guards/bailiff.guard';
import { SecurityModule } from '../security/security.module';
import { LegalDocumentsModule } from '../legal-documents/legal-documents.module';
import { BailiffBillingModule } from '../bailiff-billing/bailiff-billing.module';

/**
 * Module Cancellations — workflow d'annulation contrôlée (Sales + Lots).
 *
 * Exports : CancellationsService (utilisé par BidsService pour bloquer
 * les enchères pendant FROZEN/CANCELLATION_PENDING/CANCELLED).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([CancellationRequest, BailiffOffice]),
    SecurityModule,        // MfaEnforcementGuard dans BailiffCancellationsController (Phase 5A)
    LegalDocumentsModule,  // Sprint legal-documents : génération PV fire-and-forget
    BailiffBillingModule,  // Sprint Facturation Huissier : honoraires fire-and-forget (gated)
  ],
  controllers: [AdminCancellationsController, BailiffCancellationsController],
  providers: [CancellationsService, BailiffGuard],
  exports: [CancellationsService],
})
export class CancellationsModule {}
