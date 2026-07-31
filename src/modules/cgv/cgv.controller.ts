import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CgvService } from './cgv.service';

@Controller('cgv')
@UseGuards(JwtAuthGuard)
export class CgvController {
  constructor(private cgvService: CgvService) {}

  @Get('check')
  async check(@Req() req: any) {
    const user = req.user;
    return this.cgvService.checkAcceptance(user.id || user.sub, user.role);
  }

  @Post('accept')
  async accept(@Req() req: any, @Body() body: { type: string }) {
    const user = req.user;
    const ip = req.ip || req.headers['x-forwarded-for'] || '';
    await this.cgvService.recordAcceptance(user.id || user.sub, body.type, ip);
    return { success: true };
  }
}
