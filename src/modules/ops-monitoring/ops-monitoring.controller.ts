import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, UserRole } from '../security/decorators/roles.decorator';
import { RolesGuard } from '../security/guards/roles.guard';
import { OpsMonitoringService } from './ops-monitoring.service';

/**
 * Gardien d'exploitation — endpoints ADMIN (EXPLOITATION → « Alertes & Erreurs »).
 * Réservé admin / super_admin. Lecture seule + acquittement. Aucun secret exposé.
 */
@Controller('admin/ops/errors')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class OpsMonitoringController {
  constructor(private readonly ops: OpsMonitoringService) {}

  @Get('summary')
  summary() {
    return this.ops.summary();
  }

  @Get()
  list(@Query('status') status?: string, @Query('limit') limit?: string) {
    return this.ops.list({
      status: (status as any) || 'open',
      limit: limit ? parseInt(limit, 10) : undefined,
    });
  }

  @Patch(':id/acknowledge')
  acknowledge(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    const u = req?.user || {};
    const by = u.fullName || u.email || u.sub || 'opérateur';
    return this.ops.acknowledge(id, by);
  }
}
