import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { CONTROL_VARIANT } from '../growth-experiments.constants';

export interface VariantDef {
  key: string;
  weight: number;
  is_control?: boolean;
}

/**
 * TrafficSplitterService — répartition DÉTERMINISTE et STABLE. PUR (aucune I/O).
 *
 * Un sujet garde TOUJOURS la même variante pour une expérience donnée : l'affectation est
 * dérivée d'un hachage `sha1(expKey|subjectKey)` → bucket 0..9999. Reproductible, sans
 * état, sans Math.random. Le trafic (1/5/10/20/50/100 %) est un seuil sur le bucket.
 */
@Injectable()
export class TrafficSplitterService {
  /** Entier 0..9999 déterministe pour (expKey, subjectKey[, salt]). */
  private bucketOf(expKey: string, subjectKey: string, salt = ''): number {
    const h = crypto.createHash('sha1').update(`${expKey}|${subjectKey}|${salt}`).digest('hex');
    // 8 premiers hex → entier, modulo 10000.
    return parseInt(h.slice(0, 8), 16) % 10000;
  }

  /** Le sujet est-il dans le trafic de l'expérience ? (bucket < percent%). */
  inTraffic(expKey: string, subjectKey: string, trafficPercent: number): { in: boolean; bucket: number } {
    const bucket = this.bucketOf(expKey, subjectKey);
    return { in: bucket < Math.max(0, Math.min(100, trafficPercent)) * 100, bucket };
  }

  /** Sélection stable et pondérée d'une variante (indépendante du bucket de trafic). */
  pickVariant(expKey: string, subjectKey: string, variants: VariantDef[]): string {
    const list = (variants ?? []).filter((v) => (v.weight ?? 0) > 0);
    if (!list.length) return CONTROL_VARIANT;
    const total = list.reduce((s, v) => s + Number(v.weight), 0);
    if (total <= 0) return CONTROL_VARIANT;
    const point = this.bucketOf(expKey, subjectKey, 'variant') % total;
    let acc = 0;
    for (const v of list) {
      acc += Number(v.weight);
      if (point < acc) return v.key;
    }
    return list[list.length - 1].key;
  }
}
