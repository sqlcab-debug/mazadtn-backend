import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserAlert } from './entities/user-alert.entity';
import { UserAlertsService } from './user-alerts.service';
import { UserAlertsController } from './user-alerts.controller';
import { EmailModule } from '../email/email.module';

@Module({
  imports: [TypeOrmModule.forFeature([UserAlert]), EmailModule],
  controllers: [UserAlertsController],
  providers: [UserAlertsService],
  exports: [UserAlertsService],
})
export class UserAlertsModule {}
