import { JsonLdService } from './jsonld.service';

/** G1.4 — JSON-LD (Schema.org) build + validation. */
describe('G1.4 JsonLdService', () => {
  const svc = new JsonLdService();

  it('organization valide', () => {
    const n = svc.organization();
    expect(svc.validate(n).valid).toBe(true);
    expect(n['@type']).toBe('Organization');
  });

  it('breadcrumb valide avec positions', () => {
    const n = svc.breadcrumb([{ name: 'Accueil', path: '/' }, { name: 'Véhicules', path: '/categorie/vehicules' }]);
    expect(svc.validate(n).valid).toBe(true);
    expect(n.itemListElement[1].position).toBe(2);
  });

  it('itemList / product / auction / faq valides', () => {
    expect(svc.validate(svc.itemList('Test', [{ id: 'l1', slug: 'lot-1', title: 'Lot 1' }])).valid).toBe(true);
    expect(svc.validate(svc.product({ id: 'l1', price: 1000, title: 'Lot' })).valid).toBe(true);
    expect(svc.validate(svc.auction({ id: 's1', title: 'Vente', startsAt: '2026-07-10' })).valid).toBe(true);
    expect(svc.validate(svc.faq([{ q: 'Comment enchérir ?', a: 'En ligne.' }])).valid).toBe(true);
  });

  it('validation rejette un nœud sans @context/@type', () => {
    expect(svc.validate({}).valid).toBe(false);
    expect(svc.validate({ '@context': 'https://schema.org' }).errors).toContain('missing_type');
  });

  it('validation rejette un ItemList sans éléments', () => {
    const bad = { '@context': 'https://schema.org', '@type': 'ItemList' };
    expect(svc.validate(bad).valid).toBe(false);
  });

  it('validateAll agrège les erreurs', () => {
    const r = svc.validateAll([svc.organization(), {} as any]);
    expect(r.valid).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  });
});
