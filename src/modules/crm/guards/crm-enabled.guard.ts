/**
 * CrmEnabledGuard — 404 si CRM_ENABLED=false.
 *
 * Renvoie 404 (et non 403) pour ne pas révéler l'existence du module quand il
 * est désactivé. Appliqué au contrôleur admin CRM.
 */
import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { CrmConfigService } from '../services/crm-config.service';

@Injectable()
export class CrmEnabledGuard implements CanActivate {
  constructor(private readonly config: CrmConfigService) {}
  canActivate(): boolean {
    if (!this.config.enabled) {
      throw new NotFoundException();
    }
    return true;
  }
}
