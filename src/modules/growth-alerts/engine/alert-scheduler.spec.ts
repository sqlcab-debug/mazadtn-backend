import { AlertSchedulerService } from './alert-scheduler.service';
import { AlertPriority } from '../growth-alerts.constants';

/** G1.1 — Smart scheduler (scheduled_at). */
describe('G1.1 AlertSchedulerService', () => {
  const s = new AlertSchedulerService();

  it('P0 : immédiat (aucun décalage, jamais reporté)', () => {
    const now = new Date('2026-07-08T23:30:00.000Z'); // heures calmes
    const when = s.computeScheduledAt(AlertPriority.P0, now);
    expect(when.getTime()).toBe(now.getTime());
  });

  it('P1 : décalage court (>= now)', () => {
    const now = new Date('2026-07-08T10:00:00.000Z'); // 11h Tunis, hors heures calmes
    const when = s.computeScheduledAt(AlertPriority.P1, now);
    expect(when.getTime()).toBeGreaterThan(now.getTime());
  });

  it('P2 en heures calmes : reporté au réveil (matin)', () => {
    // 23:00 UTC = 00:00 Tunis → dans la fenêtre calme (22h→8h). Reporté.
    const now = new Date('2026-07-08T23:00:00.000Z');
    const when = s.computeScheduledAt(AlertPriority.P2, now);
    // Heure locale Tunis du résultat doit être 8h (fin des heures calmes).
    const tunisHour = (when.getUTCHours() + 1) % 24;
    expect(tunisHour).toBe(8);
    expect(when.getTime()).toBeGreaterThan(now.getTime());
  });
});
