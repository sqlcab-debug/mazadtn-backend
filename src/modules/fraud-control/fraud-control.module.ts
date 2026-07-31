import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FraudAlert } from './entities/fraud-alert.entity';
import { FraudAlertEvent } from './entities/fraud-alert-event.entity';
import { FraudControlService } from './fraud-control.service';
import { FraudDetectionService } from './fraud-detection.service';
import { FraudControlController } from './fraud-control.controller';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';

/**
 * F1.2D — Module Contrôle Fraude (EXPLOITATION).
 * 100 % ADDITIF. Lecture du métier + alertes propres. Aucune écriture métier,
 * aucune action automatique. Tables : fraud_alerts, fraud_alert_events.
 */
@Module({
  imports: [TypeOrmModule.forFeature([FraudAlert, FraudAlertEvent]), ActivityLogsModule],
  controllers: [FraudControlController],
  providers: [FraudControlService, FraudDetectionService],
  exports: [FraudControlService, FraudDetectionService],
})
export class FraudControlModule {}
