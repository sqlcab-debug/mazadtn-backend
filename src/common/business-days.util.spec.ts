import { addBusinessDays, PAYMENT_DEADLINE_BUSINESS_DAYS } from './business-days.util';

// Les tests fixent l'heure à midi UTC un jour connu pour éviter tout effet de bord
// de fuseau sur le jour de semaine (midi reste le même jour dans tous les fuseaux usuels).
const at = (iso: string) => new Date(iso + 'T12:00:00.000Z');
const dow = (d: Date) => d.getUTCDay(); // 0=dim … 6=sam (comparaison en UTC, cohérente avec `at`)

describe('addBusinessDays', () => {
  it('constante métier = 3 jours ouvrables', () => {
    expect(PAYMENT_DEADLINE_BUSINESS_DAYS).toBe(3);
  });

  it('lundi + 3 j.o. = jeudi', () => {
    // 2026-07-20 = lundi
    const r = addBusinessDays(at('2026-07-20'), 3);
    expect(r.toISOString().slice(0, 10)).toBe('2026-07-23'); // jeudi
    expect(dow(r)).toBe(4);
  });

  it('vendredi + 3 j.o. = mercredi (saute sam+dim)', () => {
    // 2026-07-24 = vendredi
    const r = addBusinessDays(at('2026-07-24'), 3);
    expect(r.toISOString().slice(0, 10)).toBe('2026-07-29'); // mercredi
    expect(dow(r)).toBe(3);
  });

  it('jeudi + 3 j.o. = mardi (saute le week-end)', () => {
    // 2026-07-23 = jeudi
    const r = addBusinessDays(at('2026-07-23'), 3);
    expect(r.toISOString().slice(0, 10)).toBe('2026-07-28'); // mardi
  });

  it('samedi + 1 j.o. = lundi', () => {
    // 2026-07-25 = samedi
    const r = addBusinessDays(at('2026-07-25'), 1);
    expect(r.toISOString().slice(0, 10)).toBe('2026-07-27'); // lundi
  });

  it('dimanche + 1 j.o. = lundi', () => {
    // 2026-07-26 = dimanche
    const r = addBusinessDays(at('2026-07-26'), 1);
    expect(r.toISOString().slice(0, 10)).toBe('2026-07-27'); // lundi
  });

  it('préserve l’heure de départ', () => {
    const src = new Date('2026-07-20T09:30:45.000Z'); // lundi
    const r = addBusinessDays(src, 3);
    expect(r.getUTCHours()).toBe(9);
    expect(r.getUTCMinutes()).toBe(30);
    expect(r.getUTCSeconds()).toBe(45);
  });

  it('0 jour ouvrable = date inchangée', () => {
    const src = at('2026-07-20');
    expect(addBusinessDays(src, 0).getTime()).toBe(src.getTime());
  });

  it('ne mute pas la date source', () => {
    const src = at('2026-07-20');
    const t0 = src.getTime();
    addBusinessDays(src, 5);
    expect(src.getTime()).toBe(t0);
  });

  it('semaine complète : lundi + 5 j.o. = lundi suivant', () => {
    const r = addBusinessDays(at('2026-07-20'), 5); // lundi +5 = lundi
    expect(r.toISOString().slice(0, 10)).toBe('2026-07-27');
    expect(dow(r)).toBe(1);
  });
});
