import {
  DecisionInputs, Recommendation, AuctionPhase, FunnelDiagnosis, Grade, LotDecisionState,
} from './decision.types';
import { classifyPhase } from './auction-phase';
import { diagnoseFunnel } from './funnel-diagnosis';
import { computePriority } from './priority-score';
import { computeConfidence } from './decision-confidence';

export const RULES_ENGINE_VERSION = 'RULES_V1';

export interface RuleContext {
  inputs: DecisionInputs; phase: AuctionPhase; funnel: FunnelDiagnosis;
  priority: number; confidence: Grade; lotState: LotDecisionState;
}

interface Rule {
  id: string;
  version: number;
  priority: number; // priorité de résolution de conflit (déterministe)
  when: (c: RuleContext) => boolean;
  build: (c: RuleContext) => Recommendation;
}

function mk(
  c: RuleContext, ruleId: string, ruleVersion: number,
  type: Recommendation['type'], severity: Recommendation['severity'],
  reasonCode: string, reason: string, signals: string[], action: string, risks: string[] = [],
): Recommendation {
  return {
    type, severity, reasonCode, humanReadableReason: reason,
    supportingSignals: signals, confidence: c.confidence, expectedImpact: 'UNKNOWN',
    risks, requiredHumanAction: action, ruleId, ruleVersion,
  };
}

/** Registre de règles VERSIONNÉES (pas de 300 if imbriqués). */
export const RULES: Rule[] = [
  {
    id: 'R-ENDED', version: 1, priority: 100,
    when: (c) => c.inputs.auctionEnded,
    build: (c) => mk(c, 'R-ENDED', 1, 'NO_ACTION', 'INFO', 'AUCTION_ENDED', 'Vente terminee — aucune promotion pertinente.', ['auctionEnded'], 'Aucune action'),
  },
  {
    id: 'R-INSUFFICIENT', version: 1, priority: 95,
    when: (c) => c.funnel === 'INSUFFICIENT_DATA' || c.confidence === 'UNKNOWN',
    build: (c) => mk(c, 'R-INSUFFICIENT', 1, 'WAIT_FOR_MORE_DATA', 'INFO', 'LOW_SAMPLE', 'Echantillon insuffisant pour une recommandation fiable.', ['sampleSize'], 'Attendre plus de donnees', ['faible volume']),
  },
  {
    id: 'R-LOW-READINESS', version: 1, priority: 90,
    when: (c) => (c.inputs.readiness ?? 100) < 40 && !c.inputs.auctionEnded && c.funnel !== 'INSUFFICIENT_DATA',
    build: (c) => mk(c, 'R-LOW-READINESS', 1, 'IMPROVE_LOT_CONTENT', 'HIGH', 'LOW_READINESS', 'Readiness faible : ameliorer le lot avant toute acquisition.', ['readiness'], 'Completer photos/description/attributs'),
  },
  {
    id: 'R-TRACKING', version: 1, priority: 80,
    when: (c) => !c.inputs.trackingReady && c.funnel !== 'INSUFFICIENT_DATA',
    build: (c) => mk(c, 'R-TRACKING', 1, 'TRACKING_FIX', 'MEDIUM', 'TRACKING_DEGRADED', 'Tracking incomplet : fiabilite des mesures reduite.', ['trackingReady'], 'Verifier le tracking/consentement'),
  },
  {
    id: 'R-TRAFFIC-GAP', version: 1, priority: 78,
    when: (c) => c.funnel === 'TRAFFIC_GAP' && (c.inputs.readiness ?? 0) >= 40 && !c.inputs.auctionEnded,
    build: (c) => mk(c, 'R-TRAFFIC-GAP', 1, c.inputs.hasActiveCampaign ? 'INCREASE_TRAFFIC' : 'CREATE_CAMPAIGN', (c.phase === 'FINAL_PUSH' || c.phase === 'URGENCY') ? 'HIGH' : 'MEDIUM', 'TRAFFIC_GAP', 'Lot pret mais trafic faible a l approche de la vente.', ['lotViews', 'readiness', 'timeToAuction'], 'Creer/renforcer une campagne (revue humaine)'),
  },
  {
    id: 'R-REG-GAP', version: 1, priority: 76,
    when: (c) => c.funnel === 'REGISTRATION_GAP',
    build: (c) => mk(c, 'R-REG-GAP', 1, 'IMPROVE_LOT_CONTENT', 'MEDIUM', 'REGISTRATION_GAP', 'Trafic suffisant mais peu d inscriptions : probleme de conversion, pas de trafic.', ['lotViews', 'registrations'], 'Ameliorer page/description/CTA/confiance'),
  },
  {
    id: 'R-BIDDER-GAP', version: 1, priority: 74,
    when: (c) => c.funnel === 'BIDDER_GAP',
    build: (c) => mk(c, 'R-BIDDER-GAP', 1, 'SEND_REMINDER', 'MEDIUM', 'BIDDER_GAP', 'Inscriptions suffisantes mais peu d encherisseurs : activation necessaire.', ['registrations', 'bidders'], 'Rappel/urgence/reassurance (revue humaine)'),
  },
  {
    id: 'R-NO-CREATIVE', version: 1, priority: 60,
    when: (c) => !c.inputs.hasApprovedCreative && c.lotState === 'NEEDS_MARKETING',
    build: (c) => mk(c, 'R-NO-CREATIVE', 1, 'GENERATE_CREATIVE', 'LOW', 'NO_CREATIVE', 'Aucun contenu marketing approuve pour promouvoir ce lot.', ['hasApprovedCreative'], 'Generer/approuver du contenu (Phase 1)'),
  },
  {
    id: 'R-HEALTHY', version: 1, priority: 10,
    when: (c) => c.funnel === 'CONVERSION_HEALTHY',
    build: (c) => mk(c, 'R-HEALTHY', 1, 'NO_ACTION', 'INFO', 'HEALTHY', 'Entonnoir sain — pas d action requise.', ['bidders', 'registrations'], 'Aucune action'),
  },
];

export function deriveLotState(inputs: DecisionInputs, funnel: FunnelDiagnosis): LotDecisionState {
  if (inputs.auctionEnded) return 'TOO_LATE';
  if (funnel === 'INSUFFICIENT_DATA') return 'INSUFFICIENT_DATA';
  if ((inputs.readiness ?? 100) < 40) return 'NEEDS_CONTENT_FIX';
  if (funnel === 'TRAFFIC_GAP' || funnel === 'REGISTRATION_GAP' || funnel === 'BIDDER_GAP') return 'NEEDS_MARKETING';
  return 'READY';
}

export interface DecisionResult {
  engineVersion: string;
  phase: AuctionPhase;
  funnel: FunnelDiagnosis;
  priorityScore: number;
  confidence: Grade;
  lotState: LotDecisionState;
  recommendations: Recommendation[];
  components: Record<string, number>;
}

/** Evalue toutes les regles, resout par priorite (deterministe), max 3 recommandations. */
export function evaluate(inputs: DecisionInputs): DecisionResult {
  const phase = classifyPhase(inputs.timeToAuctionMs, inputs.auctionEnded);
  const funnel = diagnoseFunnel(inputs);
  const prio = computePriority(inputs);
  const conf = computeConfidence(inputs);
  const lotState = deriveLotState(inputs, funnel);
  const ctx: RuleContext = { inputs, phase, funnel, priority: prio.score, confidence: conf.grade, lotState };

  const matched = RULES.filter((r) => r.when(ctx)).sort((a, b) => b.priority - a.priority);
  let recs: Recommendation[] = matched.map((r) => r.build(ctx));
  // Regle terminale en tete (ENDED / LOW_SAMPLE) → on ne garde qu'elle.
  if (recs.length && (recs[0].reasonCode === 'AUCTION_ENDED' || recs[0].reasonCode === 'LOW_SAMPLE')) recs = [recs[0]];
  if (!recs.length) {
    recs = [mk(ctx, 'R-DEFAULT', 1, 'NO_ACTION', 'INFO', 'DEFAULT_NO_ACTION', 'Aucune regle declenchee.', [], 'Aucune action')];
  }
  recs = recs.slice(0, 3);
  return {
    engineVersion: RULES_ENGINE_VERSION, phase, funnel, priorityScore: prio.score,
    confidence: conf.grade, lotState, recommendations: recs, components: prio.components,
  };
}
