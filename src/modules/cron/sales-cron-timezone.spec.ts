import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * RÉGRESSION FUSEAU (2026-07-22) — verrou anti-retour du bug « ventes activées/
 * clôturées 1 h en décalage ».
 *
 * Contexte : `sales.starts_at` / `ends_at` sont des `timestamp SANS fuseau`, écrits
 * et lus par l'app en heure locale (backend `TZ=Africa/Tunis`). La session Postgres
 * étant en UTC, une comparaison SQL nue interprète la date naïve comme UTC →
 * activation/clôture décalée d'~1 h → message « terminées » transitoire.
 *
 * Le correctif interprète explicitement la date naïve en `Africa/Tunis` dans les 4
 * requêtes timing-décisives. Ce test lit la SOURCE et échoue si le fix disparaît ou
 * si une comparaison nue réapparaît. (Comportement runtime prouvé par les E2E PG
 * isolés tzfix-isolated-e2e / tzfix-writepath-e2e.)
 */
describe('Régression fuseau — activation/clôture en heure locale Africa/Tunis', () => {
  const cronSrc = readFileSync(join(__dirname, 'sales.cron.ts'), 'utf8');
  const legalSrc = readFileSync(join(__dirname, '..', 'legal', 'legal.service.ts'), 'utf8');

  // Retire commentaires bloc /* */ et ligne // (en protégeant les URLs `://`), puis
  // aplatit les espaces — pour ne raisonner que sur le CODE, pas la documentation.
  const codeOnly = (src: string) =>
    src
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
      .replace(/\s+/g, ' ');
  const cron = codeOnly(cronSrc);
  const legal = codeOnly(legalSrc);

  it('autoActivateSales interprète starts_at en Africa/Tunis', () => {
    expect(cron).toContain("(s.starts_at AT TIME ZONE 'Africa/Tunis') <= NOW()");
  });

  it('autoCloseSales + closeOrphanLots interprètent ends_at en Africa/Tunis (≥ 2 fois)', () => {
    const n = (cron.match(/\(ends_at AT TIME ZONE 'Africa\/Tunis'\) <= NOW\(\)/g) || []).length;
    expect(n).toBeGreaterThanOrEqual(2);
  });

  it('le cron contient exactement 3 comparaisons de date en Africa/Tunis (activation + 2 clôtures)', () => {
    const n = (cron.match(/AT TIME ZONE 'Africa\/Tunis'\) <= NOW\(\)/g) || []).length;
    expect(n).toBe(3);
  });

  it('AUCUNE comparaison SQL nue starts_at/ends_at <= NOW() ne subsiste dans le cron', () => {
    const stripped = cron.replace(
      /\((?:s\.)?(?:starts_at|ends_at) AT TIME ZONE 'Africa\/Tunis'\) <= NOW\(\)/g,
      '',
    );
    expect(stripped).not.toMatch(/(?:s\.)?(?:starts_at|ends_at)\s*<=\s*NOW\(\)/i);
  });

  it('legal.service (publication superviseur) décide upcoming/active en Africa/Tunis', () => {
    expect(legal).toContain("(starts_at AT TIME ZONE 'Africa/Tunis') > NOW()");
    const stripped = legal.replace(
      /\(starts_at AT TIME ZONE 'Africa\/Tunis'\) > NOW\(\)/g,
      '',
    );
    expect(stripped).not.toMatch(/starts_at\s*>\s*NOW\(\)/i);
  });
});
