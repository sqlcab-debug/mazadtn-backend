/**
 * Guards de gating du module Facturation Huissier.
 *
 * - BillingEnabledGuard : 404 si BAILIFF_BILLING_ENABLED=false (routes admin).
 * - BillingExposedGuard : 404 si non exposé aux huissiers (OFF ou SHADOW) — routes huissier.
 *
 * Renvoie 404 (et non 403) pour ne pas révéler l'existence du module quand il est OFF.
 */
import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { BillingConfigService } from '../services/billing-config.service';

@Injectable()
export class BillingEnabledGuard implements CanActivate {
  constructor(private readonly config: BillingConfigService) {}
  canActivate(): boolean {
    if (!this.config.enabled) {
      throw new NotFoundException();
    }
    return true;
  }
}

@Injectable()
export class BillingExposedGuard implements CanActivate {
  constructor(private readonly config: BillingConfigService) {}
  canActivate(): boolean {
    if (!this.config.exposedToBailiff) {
      throw new NotFoundException();
    }
    return true;
  }
}
