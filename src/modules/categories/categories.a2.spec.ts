import { CategoriesService } from './categories.service';

/**
 * A2 (PHASE 8B-3.5) — Suppression explicite des traductions de catégorie.
 * Contrat : champ absent => conservé ; valeur non vide => normalisée (trim) ;
 * null OU chaîne vide => traduction supprimée (colonne NULL) ; nameFr => historique.
 * Test pur (repository mocke). Les fichiers .spec.ts sont exclus du build applicatif.
 */
function svcWith(cat: any): CategoriesService {
  const repo: any = { findOne: async () => cat, save: async (c: any) => c };
  return new CategoriesService(repo);
}

describe('A2 — suppression des traductions de catégorie', () => {
  it('null explicite => nameAr vidée (NULL), nameFr/nameEn préservés', async () => {
    const res = await svcWith({ id: 'c', nameFr: 'FR', nameAr: 'عربي', nameEn: 'EN' }).update(
      'c',
      { nameAr: null as any },
    );
    expect(res.nameAr).toBeNull();
    expect(res.nameFr).toBe('FR');
    expect(res.nameEn).toBe('EN');
  });

  it('chaîne vide => nameEn vidée (NULL)', async () => {
    const res = await svcWith({ id: 'c', nameFr: 'FR', nameEn: 'EN' }).update('c', { nameEn: '' });
    expect(res.nameEn).toBeNull();
  });

  it('valeur non vide => normalisée (trim)', async () => {
    const res = await svcWith({ id: 'c', nameFr: 'FR' }).update('c', { nameAr: '  نص  ' });
    expect(res.nameAr).toBe('نص');
  });

  it('champ absent => valeur conservée', async () => {
    const res = await svcWith({ id: 'c', nameFr: 'FR', nameAr: 'عربي' }).update('c', {
      nameFr: 'FR2',
    });
    expect(res.nameAr).toBe('عربي');
    expect(res.nameFr).toBe('FR2');
  });
});
