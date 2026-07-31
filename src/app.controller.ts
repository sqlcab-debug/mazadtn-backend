import { Controller, Get } from '@nestjs/common';
import { Public } from './modules/security/decorators/public.decorator';

@Controller()
export class AppController {
  @Public()
  @Get('health')
  health() {
    return {
      status: 'ok',
      service: 'mazadtn-backend',
    };
  }
}
