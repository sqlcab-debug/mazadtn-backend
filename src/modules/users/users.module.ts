import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entities/user.entity';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { CgvModule } from '../cgv/cgv.module';
import { SmsModule } from '../sms/sms.module';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { CrmModule } from '../crm/crm.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([User]),
    CgvModule,
    SmsModule,
    ActivityLogsModule,   // for audit on role/status changes
    CrmModule,            // CRM — auto-enrôlement des nouveaux utilisateurs
  ],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService, TypeOrmModule],
})
export class UsersModule {}