import { Controller, Get, Post, Put, Delete, Body, Param, Req, UseGuards, BadRequestException } from '@nestjs/common';
import { UserAlertsService } from './user-alerts.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../security/guards/roles.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';

@Controller('alerts')
@UseGuards(JwtAuthGuard)
export class UserAlertsController {
  constructor(private readonly service: UserAlertsService) {}

  /** Admin : envoi de test d'un digest d'alerte vers une adresse précise. */
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Post('test-send')
  testSend(@Body() body: { email?: string; categoryIds?: string[]; label?: string; keyword?: string }) {
    const email = String(body?.email || '').trim();
    if (!email) throw new BadRequestException('email requis');
    return this.service.sendTestAlert(email, body?.categoryIds, body?.label, body?.keyword);
  }

  @Get()
  findMine(@Req() req: any) {
    return this.service.findByUser(req.user.sub);
  }

  @Post()
  create(@Req() req: any, @Body() body: { categoryIds: string[]; frequency?: string; label?: string; keyword?: string }) {
    return this.service.create(req.user.sub, body);
  }

  @Put(':id')
  update(@Req() req: any, @Param('id') id: string, @Body() body: { categoryIds?: string[]; frequency?: string; label?: string; isActive?: boolean; keyword?: string }) {
    return this.service.update(id, req.user.sub, body);
  }

  @Delete(':id')
  remove(@Req() req: any, @Param('id') id: string) {
    return this.service.delete(id, req.user.sub);
  }
}
