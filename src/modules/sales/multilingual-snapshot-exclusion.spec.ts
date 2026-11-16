/**
 * PHASE 8B-1 — Non-régression JURIDIQUE.
 *
 * Garantit que les variantes multilingues `title_ar/en`, `description_ar/en`
 * N'ENTRENT PAS dans le payload hashé/signé des versions de vente
 * (`buildSaleSnapshot`). Toute régression (ajout d'une variante au snapshot)
 * modifierait `payload_hash` → `current_hash` de la chaîne append-only
 * `sale_versions` : ce test l'interdit.
 *
 * `buildSaleSnapshot` est une méthode pure (lit seulement `sale.*`, n'utilise
 * pas `this`) → on l'invoque via le prototype sans construire le service ni
 * ses dépendances.
 */
import { SalesService } from './sales.service';

describe('PHASE 8B-1 — exclusion des variantes des snapshots signés', () => {
  const svc: any = Object.create(SalesService.prototype);

  const saleWithVariants: any = {
    id: '00000000-0000-0000-0000-000000000001',
    title: 'Vente aux enchères de matériel agricole', // FR canonique
    slug: 'vente-materiel-agricole',
    description: 'Description FR officielle',
    status: 'active',
    saleType: 'standard',
    sellerName: 'STE EXEMPLE',
    startsAt: null,
    endsAt: null,
    // Variantes multilingues — NE DOIVENT PAS apparaître dans le snapshot :
    titleAr: 'مزاد علني لمعدات فلاحية',
    titleEn: 'Agricultural equipment auction',
    descriptionAr: 'الوصف بالعربية',
    descriptionEn: 'English description',
  };

  it('buildSaleSnapshot n’émet AUCUNE clé de variante', () => {
    const payload = svc.buildSaleSnapshot(saleWithVariants);
    const keys = Object.keys(payload);
    for (const forbidden of [
      'titleAr',
      'titleEn',
      'descriptionAr',
      'descriptionEn',
      'title_ar',
      'title_en',
      'description_ar',
      'description_en',
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it('le snapshot conserve le titre/description FR canonique', () => {
    const payload = svc.buildSaleSnapshot(saleWithVariants);
    expect(payload.title).toBe('Vente aux enchères de matériel agricole');
    expect(payload.description).toBe('Description FR officielle');
  });

  it('le payload est IDENTIQUE avec ou sans variantes renseignées (hash stable)', () => {
    const withVariants = JSON.stringify(svc.buildSaleSnapshot(saleWithVariants));
    const { titleAr, titleEn, descriptionAr, descriptionEn, ...saleFrOnly } =
      saleWithVariants;
    const withoutVariants = JSON.stringify(svc.buildSaleSnapshot(saleFrOnly));
    expect(withVariants).toBe(withoutVariants);
  });
});
