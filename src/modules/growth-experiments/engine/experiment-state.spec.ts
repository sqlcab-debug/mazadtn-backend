import { ExperimentStateService } from './experiment-state.service';
import { ExperimentStatus } from '../growth-experiments.constants';

/** G1.4A — Machine d'état. */
describe('G1.4A ExperimentStateService', () => {
  const svc = new ExperimentStateService();

  it('transitions valides', () => {
    expect(svc.canTransition(ExperimentStatus.DRAFT, ExperimentStatus.RUNNING)).toBe(true);
    expect(svc.canTransition(ExperimentStatus.RUNNING, ExperimentStatus.PAUSED)).toBe(true);
    expect(svc.canTransition(ExperimentStatus.PAUSED, ExperimentStatus.RUNNING)).toBe(true);
    expect(svc.canTransition(ExperimentStatus.RUNNING, ExperimentStatus.COMPLETED)).toBe(true);
  });

  it('transitions invalides', () => {
    expect(svc.canTransition(ExperimentStatus.DRAFT, ExperimentStatus.PAUSED)).toBe(false);
    expect(svc.canTransition(ExperimentStatus.COMPLETED, ExperimentStatus.RUNNING)).toBe(false);
    expect(svc.canTransition(ExperimentStatus.CANCELLED, ExperimentStatus.RUNNING)).toBe(false);
  });

  it('assertTransition lève sur transition invalide', () => {
    expect(() => svc.assertTransition(ExperimentStatus.DRAFT, ExperimentStatus.PAUSED)).toThrow();
    expect(() => svc.assertTransition(ExperimentStatus.DRAFT, ExperimentStatus.RUNNING)).not.toThrow();
  });

  it('états terminaux', () => {
    expect(svc.isTerminal(ExperimentStatus.COMPLETED)).toBe(true);
    expect(svc.isTerminal(ExperimentStatus.CANCELLED)).toBe(true);
    expect(svc.isTerminal(ExperimentStatus.RUNNING)).toBe(false);
  });
});
