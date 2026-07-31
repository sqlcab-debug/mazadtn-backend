import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { BankingConfigService } from './banking-config.service';

/**
 * Ferme les endpoints du Banking Configuration Center quand BANKING_CONFIG_CENTER_ENABLED=false.
 * (404 → l'interface/API n'existe pas tant que le centre n'est pas activé.)
 */
@Injectable()
export class BankingCenterEnabledGuard implements CanActivate {
  constructor(private readonly flags: BankingConfigService) {}
  canActivate(): boolean {
    if (!this.flags.isCenterEnabled()) {
      throw new NotFoundException({ error: 'BANKING_CONFIG_CENTER_DISABLED' });
    }
    return true;
  }
}
