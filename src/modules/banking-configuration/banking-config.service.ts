import { Injectable } from '@nestjs/common';

/**
 * BANKING CONFIGURATION CENTER — Feature flags (env), pattern identique au reste du backend
 * (process.env.X trim/lowercase === 'true', défaut false = comportement inchangé).
 */
@Injectable()
export class BankingConfigService {
  private flag(name: string): boolean {
    return String(process.env[name] ?? '').trim().toLowerCase() === 'true';
  }

  /** Le Banking Configuration Center (APIs admin + résolution + snapshot) est-il actif ? */
  isCenterEnabled(): boolean {
    return this.flag('BANKING_CONFIG_CENTER_ENABLED');
  }

  /** Le nouveau contenu bancaire de l'e-mail gagnant est-il activé ? (Phase B) */
  isWinnerEmailEnabled(): boolean {
    return this.flag('BANKING_WINNER_EMAIL_ENABLED');
  }

  /** Le template bilingue (arabe RTL puis français) est-il activé ? (présent en Phase A, OFF). */
  isBilingualEnabled(): boolean {
    return this.flag('BANKING_WINNER_BILINGUAL_TEMPLATE_ENABLED');
  }
}
