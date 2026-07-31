import { SeoQualityService } from './seo-quality.service';
import { JsonLdService } from '../structured-data/jsonld.service';
import { SeoQualityIssue } from '../growth-seo.constants';

/** G1.4 — SEO Quality (détection de problèmes). */
describe('G1.4 SeoQualityService', () => {
  const svc = new SeoQualityService(new JsonLdService());

  it('page complète → aucun problème', () => {
    const issues = svc.checkPage({
      path: '/categorie/x', canonical: 'https://mazadtn.com/categorie/x',
      title: 'Titre', description: 'Une description suffisamment longue pour dépasser le minimum de soixante-dix caractères requis ici.',
      jsonld: [new JsonLdService().organization()], itemCount: 5,
    });
    expect(issues).toHaveLength(0);
  });

  it('page vide + canonical manquant + meta manquante', () => {
    const issues = svc.checkPage({ path: '/x', itemCount: 0 });
    expect(issues).toContain(SeoQualityIssue.EMPTY);
    expect(issues).toContain(SeoQualityIssue.MISSING_CANONICAL);
    expect(issues).toContain(SeoQualityIssue.MISSING_META);
  });

  it('description trop courte / trop longue', () => {
    const short = svc.checkPage({ path: '/x', canonical: 'c', title: 't', description: 'court', itemCount: 1 });
    expect(short).toContain(SeoQualityIssue.DESC_SHORT);
    const long = svc.checkPage({ path: '/x', canonical: 'c', title: 't', description: 'a'.repeat(200), itemCount: 1 });
    expect(long).toContain(SeoQualityIssue.DESC_LONG);
  });

  it('JSON-LD invalide détecté', () => {
    const issues = svc.checkPage({ path: '/x', canonical: 'c', title: 't', description: 'a'.repeat(90), jsonld: [{} as any], itemCount: 1 });
    expect(issues).toContain(SeoQualityIssue.INVALID_JSON);
  });

  it('doublons de canonical', () => {
    const dups = svc.findDuplicates([
      { path: '/a', canonical: 'https://x/a' }, { path: '/b', canonical: 'https://x/a' }, { path: '/c', canonical: 'https://x/c' },
    ]);
    expect(dups).toContain('https://x/a');
    expect(dups).not.toContain('https://x/c');
  });

  it('boucle de redirection détectée', () => {
    const loops = svc.findRedirectLoops([{ from_path: '/a', to_path: '/b' }, { from_path: '/b', to_path: '/a' }]);
    expect(loops.length).toBeGreaterThan(0);
  });

  it('redirection linéaire = pas de boucle', () => {
    const loops = svc.findRedirectLoops([{ from_path: '/a', to_path: '/b' }, { from_path: '/b', to_path: '/c' }]);
    expect(loops).toHaveLength(0);
  });
});
