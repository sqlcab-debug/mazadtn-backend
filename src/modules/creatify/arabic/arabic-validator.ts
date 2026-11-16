/**
 * Validation ARABIC_ONLY d'un script marketing AVANT tout appel payant à Creatify.
 *
 * Règles (§7 du brief) :
 *  - script non vide ;
 *  - présence majoritaire de caractères arabes ;
 *  - absence de paragraphes français/anglais (run de mots latins « en phrase ») ;
 *  - marques & références en alphabet latin AUTORISÉES (JCB, Mercedes-Benz, TLT35, V200MD, IPC…) ;
 *  - chiffres autorisés.
 * La présence d'un CTA arabe est vérifiée en signal SOUPLE (n'invalide pas à elle seule).
 */

const ARABIC_RANGE = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;
const ARABIC_GLOBAL = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/g;
// Lettres latines y compris accentuées (Latin-1) → détecte aussi le français accentué.
const LATIN_LETTER = /[A-Za-zÀ-ÖØ-öø-ÿ]/;
const LATIN_LETTER_GLOBAL = /[A-Za-zÀ-ÖØ-öø-ÿ]/g;

// Un « mot latin » = token composé de lettres latines / chiffres / tirets (marque, modèle, réf).
const LATIN_WORD = /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ0-9._/-]*$/;

// CTA arabes autorisés (signal souple).
const CTA_HINTS = [
  'سجّل', 'سجل', 'شارك', 'المزاد', 'قدّم', 'قدم', 'عرض', 'الفرصة', 'اكتشف', 'الآن',
];

export interface ArabicValidationResult {
  passed: boolean;
  reasons: string[];
  arabicChars: number;
  latinLetters: number;
  arabicRatio: number;
  maxConsecutiveLatinWords: number;
  ctaPresent: boolean;
}

export interface ArabicValidationOptions {
  /** Longueur minimale de caractères arabes exigée. */
  minArabicChars?: number;
  /** Ratio arabe minimal parmi (arabe + latin). */
  minArabicRatio?: number;
  /** Nb max de mots latins consécutifs toléré (au-delà = paragraphe FR/EN → rejet). */
  maxConsecutiveLatinWords?: number;
}

const DEFAULTS: Required<ArabicValidationOptions> = {
  minArabicChars: 10,
  minArabicRatio: 0.5,
  maxConsecutiveLatinWords: 4,
};

export function validateArabicScript(
  script: string,
  options: ArabicValidationOptions = {},
): ArabicValidationResult {
  const opt = { ...DEFAULTS, ...options };
  const reasons: string[] = [];
  const text = String(script || '').trim();

  const arabicChars = (text.match(ARABIC_GLOBAL) || []).length;
  const latinLetters = (text.match(LATIN_LETTER_GLOBAL) || []).length;
  const denom = arabicChars + latinLetters;
  const arabicRatio = denom > 0 ? arabicChars / denom : 0;

  // Plus longue séquence de mots purement latins consécutifs (détection paragraphe FR/EN).
  let maxConsecutiveLatinWords = 0;
  let run = 0;
  for (const token of text.split(/\s+/).filter(Boolean)) {
    const hasArabic = ARABIC_RANGE.test(token);
    const isLatinWord = !hasArabic && LATIN_WORD.test(token) && LATIN_LETTER.test(token);
    if (isLatinWord) {
      run += 1;
      if (run > maxConsecutiveLatinWords) maxConsecutiveLatinWords = run;
    } else {
      run = 0;
    }
  }

  const ctaPresent = CTA_HINTS.some((h) => text.includes(h));

  if (text.length === 0) reasons.push('EMPTY_SCRIPT');
  if (arabicChars < opt.minArabicChars) reasons.push('INSUFFICIENT_ARABIC');
  if (arabicRatio < opt.minArabicRatio) reasons.push('NOT_MAJORITY_ARABIC');
  if (maxConsecutiveLatinWords > opt.maxConsecutiveLatinWords) {
    reasons.push('LATIN_PARAGRAPH_DETECTED');
  }

  return {
    passed: reasons.length === 0,
    reasons,
    arabicChars,
    latinLetters,
    arabicRatio: Number(arabicRatio.toFixed(4)),
    maxConsecutiveLatinWords,
    ctaPresent,
  };
}
