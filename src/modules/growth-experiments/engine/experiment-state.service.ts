import { Injectable } from '@nestjs/common';
import { ExperimentStatus, STATUS_TRANSITIONS } from '../growth-experiments.constants';

/**
 * ExperimentStateService — machine d'état PURE (Phase 3). Valide les transitions
 * draft→scheduled→running→paused→completed/cancelled. « running » = actif EN SHADOW.
 */
@Injectable()
export class ExperimentStateService {
  canTransition(from: string, to: string): boolean {
    const allowed = STATUS_TRANSITIONS[from as ExperimentStatus];
    return Array.isArray(allowed) && allowed.includes(to as ExperimentStatus);
  }

  assertTransition(from: string, to: string): void {
    if (!this.canTransition(from, to)) {
      throw new Error(`Transition invalide ${from} → ${to}`);
    }
  }

  isTerminal(status: string): boolean {
    return status === ExperimentStatus.COMPLETED || status === ExperimentStatus.CANCELLED;
  }
}
