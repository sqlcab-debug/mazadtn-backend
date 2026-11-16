import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { SupportModule } from '../support/support.module';
import { EmailModule } from '../email/email.module';
import { OpsMonitoringService } from './ops-monitoring.service';
import { OpsMonitoringController } from './ops-monitoring.controller';
import { OpsErrorFilter } from './ops-error.filter';

/**
 * Gardien d'exploitation — capture des incidents backend (5xx) → cockpit
 * Exploitation + ticket Support Client système.
 *
 * 100 % ADDITIF. INERTE tant que OPS_ERROR_WATCHER_ENABLED=false (défaut) :
 * le filtre délègue au comportement Nest par défaut sans rien écrire. La DDL
 * (ops_error_events) est idempotente et la table reste vide hors activation.
 *
 * Le filtre est enregistré via APP_FILTER (DI + adaptateur HTTP). Il s'AJOUTE
 * aux filtres existants et préserve strictement les réponses d'erreur.
 */
@Module({
  imports: [SupportModule, EmailModule],
  controllers: [OpsMonitoringController],
  providers: [
    OpsMonitoringService,
    { provide: APP_FILTER, useClass: OpsErrorFilter },
  ],
  exports: [OpsMonitoringService],
})
export class OpsMonitoringModule {}
