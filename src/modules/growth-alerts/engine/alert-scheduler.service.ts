import { Injectable } from '@nestjs/common';
import { AlertPriority, QUIET_HOURS, SCHEDULE_DELAY_MINUTES } from '../growth-alerts.constants';

/**
 * AlertSchedulerService — calcule QUAND une alerte devrait partir (`scheduled_at`).
 * NE DÉCLENCHE RIEN (shadow) : produit seulement une date planifiée.
 *  - décalage par priorité (P0 immédiat → P3 quotidien) ;
 *  - respect des heures calmes (report au réveil, sauf P0 critique).
 */
@Injectable()
export class AlertSchedulerService {
  /** Heure locale (Tunis) approximée depuis un instant UTC. */
  private static tunisHour(d: Date): number {
    // Africa/Tunis = UTC+1 (pas de DST). Décalage fixe suffisant pour le shadow.
    return (d.getUTCHours() + 1) % 24;
  }

  /** Retourne la date planifiée pour un match de priorité donnée. */
  computeScheduledAt(priority: AlertPriority, now: Date = new Date()): Date {
    const delayMin = SCHEDULE_DELAY_MINUTES[priority] ?? 60;
    let when = new Date(now.getTime() + delayMin * 60_000);

    // P0 : critique → jamais reporté par les heures calmes.
    if (priority === AlertPriority.P0) return when;

    // Autres : si tombe dans les heures calmes, reporter à l'heure de réveil.
    const h = AlertSchedulerService.tunisHour(when);
    const inQuiet = QUIET_HOURS.start > QUIET_HOURS.end
      ? h >= QUIET_HOURS.start || h < QUIET_HOURS.end // fenêtre traversant minuit
      : h >= QUIET_HOURS.start && h < QUIET_HOURS.end;
    if (inQuiet) {
      const wake = new Date(when);
      // Avancer jusqu'à QUIET_HOURS.end (heure locale) le prochain matin.
      const localH = AlertSchedulerService.tunisHour(wake);
      let addHours = (QUIET_HOURS.end - localH + 24) % 24;
      if (addHours === 0) addHours = 24;
      when = new Date(wake.getTime() + addHours * 3_600_000);
      when.setUTCMinutes(0, 0, 0);
    }
    return when;
  }
}
