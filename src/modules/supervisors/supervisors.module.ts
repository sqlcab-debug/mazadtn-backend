import { Module } from '@nestjs/common';
import { SupervisorsController } from './supervisors.controller';

@Module({
  controllers: [SupervisorsController],
})
export class SupervisorsModule {}
