/**
 * PHASE 8B-2 — sérialisation publique des variantes multilingues.
 * Vérifie que les variantes `*_ar/en` sont exposées à tous les viewers
 * (non confidentielles) ET que `reservePrice` reste masqué pour anonyme/acheteur
 * (non-régression P0), tout en restant visible pour les rôles autorisés.
 */
import { serializeLotForViewer } from './public-lot.serializer';

const lot: any = {
  id: 'lot-1',
  title: 'Titre FR',
  titleAr: 'عنوان',
  titleEn: 'Title EN',
  descriptionAr: 'وصف',
  descriptionEn: 'Desc EN',
  reservePrice: '12000.000',
  currentPrice: '5000.000',
};

describe('PHASE 8B-2 — serializeLotForViewer + variantes multilingues', () => {
  it('anonyme : variantes exposées, reservePrice MASQUÉ', () => {
    const r: any = serializeLotForViewer({ ...lot }, null);
    expect(r.titleAr).toBe('عنوان');
    expect(r.titleEn).toBe('Title EN');
    expect(r.descriptionAr).toBe('وصف');
    expect(r.descriptionEn).toBe('Desc EN');
    expect('reservePrice' in r).toBe(false); // clé supprimée, pas seulement null
  });

  it('acheteur : variantes exposées, reservePrice MASQUÉ', () => {
    const r: any = serializeLotForViewer({ ...lot }, { role: 'buyer' });
    expect(r.titleAr).toBe('عنوان');
    expect('reservePrice' in r).toBe(false);
  });

  it('admin/superviseur/huissier : variantes ET reservePrice visibles', () => {
    for (const role of ['admin', 'super_admin', 'supervisor', 'bailiff']) {
      const r: any = serializeLotForViewer({ ...lot }, { role });
      expect(r.titleAr).toBe('عنوان');
      expect(r.reservePrice).toBe('12000.000');
    }
  });
});
