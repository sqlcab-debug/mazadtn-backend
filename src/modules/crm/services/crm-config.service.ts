/**
 * CrmConfigService — feature flags du module CRM Admin.
 * Calque BillingConfigService : activation progressive sans redéploiement.
 *
 * Variables d'environnement :
 *   CRM_ENABLED=false            → désactive tous les endpoints CRM (404) et toute logique
 *   CRM_AUTOMATION_ENABLED=false → désactive toute automatisation (sync cron, relances…)
 *
 * Tant que CRM_ENABLED=false : aucun impact sur l'existant, aucun endpoint exposé.
 */
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class CrmConfigService {
  constructor(private readonly config: ConfigService) {}

  /** true → endpoints CRM exposés. Défaut false (déploiement dark). */
  get enabled(): boolean {
    return this.getBool('CRM_ENABLED', false);
  }

  /** true → automatisations CRM actives (sync planifiée, relances). Défaut false. */
  get automationEnabled(): boolean {
    return this.getBool('CRM_AUTOMATION_ENABLED', false);
  }

  private getBool(key: string, defaultValue: boolean): boolean {
    const val = this.config.get<string>(key);
    if (val === undefined || val === null || val === '') return defaultValue;
    return val.toLowerCase() !== 'false' && val !== '0';
  }
}
