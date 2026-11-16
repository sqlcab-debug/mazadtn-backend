import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CreatifyVideoJob } from './entities/creatify-video-job.entity';
import { CreatifyConfig } from './creatify.config';
import { CreatifyClient } from './creatify.client';
import { CreatifyService } from './creatify.service';
import { CreatifyPolling } from './creatify.polling';
import { CreatifyAdminController } from './creatify-admin.controller';
import { CreatifyWebhookController } from './webhook/creatify-webhook.controller';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';

/**
 * Connecteur MazadTN × Creatify (vidéos marketing IA, ARABIC_ONLY).
 * Inerte tant que CREATIFY_ENABLED=false. Aucun secret côté frontend.
 */
@Module({
  imports: [TypeOrmModule.forFeature([CreatifyVideoJob]), ActivityLogsModule],
  controllers: [CreatifyAdminController, CreatifyWebhookController],
  providers: [CreatifyConfig, CreatifyClient, CreatifyService, CreatifyPolling],
  exports: [CreatifyService],
})
export class CreatifyModule {}
