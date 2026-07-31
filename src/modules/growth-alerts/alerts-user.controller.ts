import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AlertsRulesService } from './alerts-rules.service';
import { CreateAlertRuleDto, UpdateAlertRuleDto } from './dto/growth-alerts.dto';
import { ALL_RULE_TYPES } from './growth-alerts.constants';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * Smart Alerts — API utilisateur (`/api/me/alerts`).
 * Gère les RÈGLES d'alerte (préférences) de l'utilisateur. AUCUN envoi : le moteur
 * calcule en shadow. Distinct de `/api/alerts` (alertes email réelles, module user-alerts).
 */
@Controller('me/alerts')
@UseGuards(JwtAuthGuard)
export class AlertsUserController {
  constructor(
    private readonly rules: AlertsRulesService,
    @InjectDataSource() private readonly ds: DataSource,
  ) {}

  private uid(req: any): string {
    return req.user?.sub || req.user?.id;
  }

  /** Types de règles disponibles (référentiel). */
  @Get('types')
  types() {
    return { types: ALL_RULE_TYPES };
  }

  /** Historique SHADOW des alertes calculées pour l'utilisateur (jamais envoyées). */
  @Get('history')
  async history(@Req() req: any) {
    try {
      return await this.ds.query(
        `SELECT event_type, priority, channel, status, created_at
         FROM mazadtn.growth_alert_history WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`,
        [this.uid(req)],
      );
    } catch {
      return [];
    }
  }

  @Get()
  list(@Req() req: any) {
    return this.rules.listForUser(this.uid(req));
  }

  @Get(':id')
  getOne(@Param('id') id: string, @Req() req: any) {
    return this.rules.getOne(this.uid(req), id);
  }

  @Post()
  create(@Body() dto: CreateAlertRuleDto, @Req() req: any) {
    return this.rules.create(this.uid(req), dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateAlertRuleDto, @Req() req: any) {
    return this.rules.update(this.uid(req), id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Req() req: any) {
    return this.rules.remove(this.uid(req), id);
  }
}
