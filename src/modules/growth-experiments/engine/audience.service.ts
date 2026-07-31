import { Injectable } from '@nestjs/common';
import { AudienceType, SubjectContext } from '../growth-experiments.constants';

export interface AudienceRule {
  audience_type: string;
  config?: Record<string, any>;
}

/**
 * AudienceService — matching d'audience DÉTERMINISTE (pur). Un sujet correspond à une
 * expérience s'il matche AU MOINS une de ses règles d'audience (ou 'all' / aucune règle).
 */
@Injectable()
export class AudienceService {
  private matchesRule(ctx: SubjectContext, rule: AudienceRule): boolean {
    const cfg = rule.config ?? {};
    switch (rule.audience_type as AudienceType) {
      case AudienceType.ALL: return true;
      case AudienceType.NEW_USERS: return !!ctx.isNewUser;
      case AudienceType.ACTIVE_BUYERS: return !!ctx.isBuyer;
      case AudienceType.ACTIVE_SELLERS: return !!ctx.isSeller;
      case AudienceType.ANONYMOUS: return !ctx.userId;
      case AudienceType.SEGMENT:
        return Array.isArray(ctx.segments) && !!cfg.segmentKey && ctx.segments.includes(String(cfg.segmentKey));
      case AudienceType.COUNTRY:
        return this.eqOrIn(ctx.country, cfg.country, cfg.countries);
      case AudienceType.LANGUAGE:
        return this.eqOrIn(ctx.language, cfg.language, cfg.languages);
      case AudienceType.DEVICE:
        return this.eqOrIn(ctx.device, cfg.device, cfg.devices);
      case AudienceType.REGION:
        return this.eqOrIn(ctx.region, cfg.region, cfg.regions);
      default:
        return false;
    }
  }

  private eqOrIn(value?: string | null, single?: string, list?: string[]): boolean {
    if (!value) return false;
    const v = String(value).toLowerCase();
    if (single && v === String(single).toLowerCase()) return true;
    if (Array.isArray(list) && list.map((x) => String(x).toLowerCase()).includes(v)) return true;
    return false;
  }

  /** Le sujet correspond-il à l'audience de l'expérience ? Aucune règle ⇒ 'all'. */
  matches(ctx: SubjectContext, rules: AudienceRule[]): boolean {
    if (!rules || rules.length === 0) return true; // pas de restriction = tout le monde
    return rules.some((r) => this.matchesRule(ctx, r));
  }
}
