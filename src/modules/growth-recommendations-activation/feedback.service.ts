import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { GrowthConfigService } from '../growth-foundations/config/growth-config.service';
import { ALL_FEEDBACK_TYPES } from './activation.constants';

export interface FeedbackInput {
  feedbackType: string;
  lotId?: string | null;
  saleId?: string | null;
  exposureId?: string | null;
  context?: string | null;
}

/**
 * FeedbackService — squelette de feedback (Phase 7). Écrit un signal SHADOW si disponible.
 * PAS de boucle d'apprentissage en G1.3. Gaté (activation). Sanitizé : uniquement des
 * identifiants + un type parmi la liste blanche (aucune PII). Ne lève pas en shadow-off.
 */
@Injectable()
export class FeedbackService {
  private readonly stats = { recorded: 0, rejected: 0 };

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: GrowthConfigService,
  ) {}

  getStats() {
    return { ...this.stats };
  }

  private isUuid(v?: string | null): boolean {
    return !!v && /^[0-9a-f-]{36}$/i.test(String(v));
  }

  async record(userId: string | null, input: FeedbackInput): Promise<{ recorded: boolean }> {
    // Gate : si l'activation est OFF, on ignore silencieusement (aucun effet).
    if (!(await this.config.isEnabled()) || !(await this.config.isRecoActivationEnabled())) {
      return { recorded: false };
    }
    const type = String(input?.feedbackType || '').toLowerCase();
    if (!ALL_FEEDBACK_TYPES.includes(type)) {
      this.stats.rejected++;
      throw new BadRequestException(`feedbackType invalide. Autorisés : ${ALL_FEEDBACK_TYPES.join(', ')}`);
    }
    try {
      await this.ds.query(
        `INSERT INTO mazadtn.growth_recommendation_feedback
           (user_id, exposure_id, lot_id, sale_id, feedback_type, context, shadow)
         VALUES ($1,$2,$3,$4,$5,$6,true)`,
        [
          userId ?? null,
          this.isUuid(input.exposureId) ? input.exposureId : null,
          this.isUuid(input.lotId) ? input.lotId : null,
          this.isUuid(input.saleId) ? input.saleId : null,
          type,
          input.context ? String(input.context).slice(0, 30) : null,
        ],
      );
      this.stats.recorded++;
      return { recorded: true };
    } catch {
      this.stats.rejected++;
      return { recorded: false };
    }
  }
}
