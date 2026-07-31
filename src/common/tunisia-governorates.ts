/**
 * Les 24 gouvernorats tunisiens (orthographe FR canonique).
 * Utilisé pour valider/normaliser la ville saisie à l'inscription afin de
 * garantir des données homogènes (segmentation CRM + Brevo fiable).
 */
export const TUNISIA_GOVERNORATES = [
  'Ariana',
  'Béja',
  'Ben Arous',
  'Bizerte',
  'Gabès',
  'Gafsa',
  'Jendouba',
  'Kairouan',
  'Kasserine',
  'Kébili',
  'Le Kef',
  'Mahdia',
  'Manouba',
  'Médenine',
  'Monastir',
  'Nabeul',
  'Sfax',
  'Sidi Bouzid',
  'Siliana',
  'Sousse',
  'Tataouine',
  'Tozeur',
  'Tunis',
  'Zaghouan',
] as const;

const ACCENT_MAP: Record<string, string> = {
  à: 'a', â: 'a', ä: 'a',
  é: 'e', è: 'e', ê: 'e', ë: 'e',
  î: 'i', ï: 'i',
  ô: 'o', ö: 'o',
  ù: 'u', û: 'u', ü: 'u',
  ç: 'c',
};

/** Enlève accents + met en minuscule pour comparer sans casse ni diacritiques. */
function fold(s: string): string {
  return s
    .toLowerCase()
    .split('')
    .map((c) => ACCENT_MAP[c] || c)
    .join('')
    .trim();
}

/**
 * Normalise une ville saisie vers le gouvernorat canonique.
 * Retourne la forme canonique si elle correspond à un gouvernorat connu
 * (insensible à la casse/aux accents), sinon `null`.
 */
export function normalizeGovernorate(input: unknown): string | null {
  if (!input) return null;
  const target = fold(String(input));
  if (!target) return null;
  for (const g of TUNISIA_GOVERNORATES) {
    if (fold(g) === target) return g;
  }
  return null;
}
