import { Injectable } from '@nestjs/common';
import {
  AIProvider, AIRequest, AIResult, AIGenerationType, AILanguage,
  MarketingChannel, SafeLotMarketingContext,
} from './ai-provider.types';
import { validateOutput } from './structured-output.validator';

/**
 * MockAIProvider — provider DÉTERMINISTE, SANS réseau, SANS coût.
 * Utilisé en tests/CI/DEV. **N'invente jamais** de fait : n'utilise que le contexte ;
 * toute donnée absente est listée dans missingInformation. Multilingue fr/ar/en.
 */
@Injectable()
export class MockAiProvider implements AIProvider {
  readonly name = 'mock';
  readonly model = 'mock-deterministic-v1';

  async healthCheck() {
    return { ok: true, provider: this.name };
  }

  async generateStructured<T = any>(req: AIRequest): Promise<AIResult<T>> {
    const data = this.build(req) as any;
    const v = validateOutput(req.generationType, data);
    const outStr = JSON.stringify(data);
    return {
      data,
      usage: {
        inputTokens: Math.ceil(JSON.stringify(req.context).length / 4),
        outputTokens: Math.ceil(outStr.length / 4),
        costEstimate: 0,
      },
      provider: this.name,
      model: this.model,
      promptName: req.promptName,
      promptVersion: req.promptVersion,
      latencyMs: 1,
      status: v.valid ? 'OK' : 'INVALID',
    };
  }

  private missing(c: SafeLotMarketingContext): string[] {
    const m: string[] = [];
    if (!c.brand) m.push('marque non renseignée');
    if (!c.model) m.push('modèle non renseigné');
    if (c.year == null) m.push('année non renseignée');
    if (!c.description || c.description.length < 60) m.push('description trop courte');
    if (c.imageCount < 3) m.push(`photos insuffisantes (${c.imageCount})`);
    if (c.startingPrice == null) m.push('prix de départ absent');
    if (!c.locationGeneral) m.push('localisation absente');
    return m;
  }

  /** Libellé produit à partir des SEULS faits connus (jamais inventé). */
  private label(c: SafeLotMarketingContext): string {
    return [c.brand, c.model, c.year ? String(c.year) : null]
      .filter(Boolean)
      .join(' ') || c.title || 'ce lot';
  }

  private t(lang: AILanguage, fr: string, ar: string, en: string): string {
    return lang === 'ar' ? ar : lang === 'en' ? en : fr;
  }

  private build(req: AIRequest): any {
    const c = req.context;
    const lang = req.language;
    switch (req.generationType) {
      case AIGenerationType.LOT_ANALYSIS:
        return this.analysis(c, lang);
      case AIGenerationType.VIDEO_SCRIPT:
        return this.video(c, lang);
      case AIGenerationType.AUDIENCE_SUGGESTION:
        return { targetProfiles: this.audiences(c) };
      case AIGenerationType.SEO_CONTENT:
        return this.seo(c, lang, req.variant || 'A');
      case AIGenerationType.MARKETING_CONTENT:
      default:
        return this.channel(c, lang, req.channel || 'facebook', req.variant || 'A');
    }
  }

  private audiences(c: SafeLotMarketingContext): string[] {
    const cat = (c.category || '').toLowerCase();
    if (/véhic|vehic|auto|moto|camion/.test(cat)) return ['Garagistes', 'Revendeurs auto', 'Transporteurs', 'Particuliers'];
    if (/btp|engin|industri|outill/.test(cat)) return ['Entreprises BTP', 'Industriels', 'Loueurs de matériel', 'Revendeurs'];
    if (/agric/.test(cat)) return ['Agriculteurs', 'Coopératives', 'Revendeurs agricoles'];
    if (/immob/.test(cat)) return ['Investisseurs', 'Promoteurs', 'Particuliers'];
    return ['Professionnels du secteur', 'Revendeurs', 'Particuliers avertis'];
  }

  private analysis(c: SafeLotMarketingContext, lang: AILanguage) {
    const label = this.label(c);
    const points: string[] = [];
    if (c.brand) points.push(this.t(lang, `Marque ${c.brand}`, `العلامة ${c.brand}`, `Brand ${c.brand}`));
    if (c.condition) points.push(this.t(lang, `État : ${c.condition}`, `الحالة: ${c.condition}`, `Condition: ${c.condition}`));
    if (c.startingPrice != null) points.push(this.t(lang, `Prix de départ ${c.startingPrice} ${c.currency}`, `سعر الانطلاق ${c.startingPrice} ${c.currency}`, `Starting price ${c.startingPrice} ${c.currency}`));
    if (c.locationGeneral) points.push(this.t(lang, `Localisation : ${c.locationGeneral}`, `الموقع: ${c.locationGeneral}`, `Location: ${c.locationGeneral}`));
    return {
      summary: this.t(lang,
        `Lot « ${label} » proposé aux enchères sur MazadTN.`,
        `المعروض « ${label} » في مزاد على MazadTN.`,
        `Auction lot "${label}" listed on MazadTN.`),
      sellingPoints: points.length ? points : [this.t(lang, 'Vente aux enchères transparente', 'مزاد شفاف', 'Transparent auction')],
      potentialConcerns: c.imageCount < 3 ? [this.t(lang, 'Peu de photos', 'صور قليلة', 'Few photos')] : [],
      targetProfiles: this.audiences(c),
      marketingAngles: [
        this.t(lang, 'Opportunité aux enchères', 'فرصة في المزاد', 'Auction opportunity'),
        this.t(lang, 'Prix fixé par la concurrence', 'السعر تحدده المنافسة', 'Price set by competition'),
      ],
      missingInformation: this.missing(c),
      recommendedChannels: (c.sellerType === 'pro'
        ? ['linkedin', 'facebook', 'seo']
        : ['facebook', 'instagram', 'seo']) as MarketingChannel[],
      contentRisks: [],
      confidence: (c.hasTitle && c.category ? (c.imageCount >= 3 ? 'HIGH' : 'MEDIUM') : 'LOW') as 'LOW' | 'MEDIUM' | 'HIGH',
    };
  }

  private cta(lang: AILanguage): string {
    return this.t(lang, 'Enchérir maintenant sur MazadTN', 'زايد الآن على MazadTN', 'Bid now on MazadTN');
  }
  private tags(c: SafeLotMarketingContext): string[] {
    const base = ['#MazadTN', '#Enchères', '#Tunisie'];
    if (c.brand) base.push('#' + c.brand.replace(/\s+/g, ''));
    if (c.category) base.push('#' + c.category.replace(/\s+/g, ''));
    return base.slice(0, 6);
  }

  private channel(c: SafeLotMarketingContext, lang: AILanguage, channel: MarketingChannel, variant: 'A' | 'B' | 'C') {
    const label = this.label(c);
    const urgency = variant === 'B';
    const pro = variant === 'C' || channel === 'linkedin';
    const head = urgency
      ? this.t(lang, `Dernière chance : ${label}`, `آخر فرصة: ${label}`, `Last chance: ${label}`)
      : this.t(lang, `${label} aux enchères`, `${label} في المزاد`, `${label} at auction`);
    let fields: Record<string, unknown> = {};
    if (channel === 'facebook') {
      fields = { headline: head, primaryText: this.t(lang, `Découvrez ${label} sur MazadTN.`, `اكتشف ${label} على MazadTN.`, `Discover ${label} on MazadTN.`), shortDescription: label, cta: this.cta(lang), recommendedVisualAngle: this.t(lang, 'Photo 3/4 avant', 'صورة أمامية 3/4', 'Front 3/4 photo') };
    } else if (channel === 'instagram') {
      fields = { caption: this.t(lang, `${label} — enchères ouvertes ✨`, `${label} — المزاد مفتوح ✨`, `${label} — bidding open ✨`), shortCaption: label, storyText: this.cta(lang), reelHook: head, cta: this.cta(lang) };
    } else if (channel === 'tiktok') {
      fields = { hook: head, caption: label, videoConcept: this.t(lang, 'Tour rapide du lot', 'جولة سريعة', 'Quick tour'), sceneOutline: ['Intro', 'Détails', 'CTA'], cta: this.cta(lang) };
    } else if (channel === 'linkedin') {
      fields = { professionalPost: this.t(lang, `Opportunité B2B : ${label} disponible aux enchères sur MazadTN.`, `فرصة B2B: ${label} في المزاد على MazadTN.`, `B2B opportunity: ${label} at auction on MazadTN.`), shortVersion: label, businessAngle: this.t(lang, 'Actif professionnel valorisé par la concurrence', 'أصل مهني', 'Professional asset'), cta: this.cta(lang) };
    } else if (channel === 'email') {
      fields = { subject: head, preheader: label, headline: head, body: this.t(lang, `Le lot ${label} est en vente aux enchères sur MazadTN.`, `المعروض ${label} في المزاد على MazadTN.`, `Lot ${label} is up for auction on MazadTN.`), cta: this.cta(lang) };
    } else {
      fields = { headline: head, body: label, cta: this.cta(lang) };
    }
    void pro;
    return { channel, language: lang, variant, fields, hashtags: this.tags(c) };
  }

  private seo(c: SafeLotMarketingContext, lang: AILanguage, variant: 'A' | 'B' | 'C') {
    const label = this.label(c);
    return {
      channel: 'seo' as MarketingChannel, language: lang, variant,
      fields: {
        seoTitle: this.t(lang, `${label} aux enchères | MazadTN`, `${label} في المزاد | MazadTN`, `${label} at auction | MazadTN`),
        metaDescription: this.t(lang, `Enchérissez sur ${label} sur MazadTN, enchères en ligne en Tunisie.`, `زايد على ${label} على MazadTN.`, `Bid on ${label} on MazadTN, online auctions in Tunisia.`).slice(0, 160),
        keywords: [label, c.category, 'enchères', 'MazadTN'].filter(Boolean),
        suggestedSlug: (label || 'lot').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60),
        structuredSummary: label,
        searchIntent: 'transactional',
      },
      hashtags: [],
    };
  }

  private video(c: SafeLotMarketingContext, lang: AILanguage) {
    const label = this.label(c);
    return {
      durationSeconds: 30,
      hook: this.t(lang, `${label} : à saisir aux enchères !`, `${label}: في المزاد!`, `${label}: grab it at auction!`),
      scenes: [
        { index: 1, onScreenText: label, voiceover: this.t(lang, `Voici ${label}.`, `هذا ${label}.`, `This is ${label}.`) },
        { index: 2, onScreenText: c.locationGeneral || 'MazadTN', voiceover: this.t(lang, 'Détails et état à vérifier sur la fiche.', 'التفاصيل على الصفحة.', 'Details on the listing.') },
        { index: 3, onScreenText: this.cta(lang), voiceover: this.cta(lang) },
      ],
      cta: this.cta(lang),
      closing: 'MazadTN',
    };
  }
}
