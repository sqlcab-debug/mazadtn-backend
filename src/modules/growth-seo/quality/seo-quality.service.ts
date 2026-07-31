import { Injectable } from '@nestjs/common';
import { META_LIMITS, SeoQualityIssue } from '../growth-seo.constants';
import { JsonLdService } from '../structured-data/jsonld.service';

/** Représentation d'une page pour le contrôle qualité. */
export interface QualityPage {
  path: string;
  canonical?: string | null;
  title?: string | null;
  description?: string | null;
  jsonld?: any[];
  itemCount?: number;
}

/**
 * SeoQualityService — détecte les problèmes SEO (Phase 8). PUR (checkPage) + agrégats
 * (doublons, boucles de redirection). Aucune écriture. SHADOW.
 */
@Injectable()
export class SeoQualityService {
  constructor(private readonly jsonld: JsonLdService) {}

  /** Contrôle d'une page isolée. */
  checkPage(p: QualityPage): SeoQualityIssue[] {
    const issues: SeoQualityIssue[] = [];
    if ((p.itemCount ?? 0) === 0) issues.push(SeoQualityIssue.EMPTY);
    if (!p.canonical) issues.push(SeoQualityIssue.MISSING_CANONICAL);
    if (!p.title || !p.description) issues.push(SeoQualityIssue.MISSING_META);
    if (p.description) {
      if (p.description.length < META_LIMITS.descMin) issues.push(SeoQualityIssue.DESC_SHORT);
      if (p.description.length > META_LIMITS.descMax) issues.push(SeoQualityIssue.DESC_LONG);
    }
    if (p.jsonld && p.jsonld.length) {
      const v = this.jsonld.validateAll(p.jsonld);
      if (!v.valid) issues.push(SeoQualityIssue.INVALID_JSON);
    }
    return issues;
  }

  /** Doublons de canonical/chemin sur un ensemble de pages. */
  findDuplicates(pages: QualityPage[]): string[] {
    const seen = new Map<string, number>();
    const dups: string[] = [];
    for (const p of pages) {
      const key = (p.canonical || p.path || '').toLowerCase();
      if (!key) continue;
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (n === 2) dups.push(key);
    }
    return dups;
  }

  /** Détection de boucles de redirection (from→to). */
  findRedirectLoops(redirects: Array<{ from_path: string; to_path: string }>): string[] {
    const map = new Map<string, string>();
    for (const r of redirects) map.set(r.from_path, r.to_path);
    const loops: string[] = [];
    for (const start of map.keys()) {
      let cur: string | undefined = start;
      const seen = new Set<string>();
      let steps = 0;
      while (cur && map.has(cur) && steps < 50) {
        if (seen.has(cur)) { loops.push(start); break; }
        seen.add(cur);
        cur = map.get(cur);
        steps++;
      }
    }
    return Array.from(new Set(loops));
  }
}
