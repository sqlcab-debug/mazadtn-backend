/**
 * Fix « lot adjugé + minuteur actif » — synchro ends_at à la clôture (gatée).
 * Teste la construction du SQL de clôture sans base réelle.
 */
import {
  lotCloseUpdateSql,
  lotCloseSyncEndsAtEnabled,
} from '../../src/modules/cron/lot-close.util';

const SAVED = { ...process.env };

describe('lot-close — synchro ends_at gatée', () => {
  afterEach(() => {
    process.env = { ...SAVED };
  });

  it('flag OFF (défaut): UPDATE simple (statut + updated_at), pas de ends_at', () => {
    const sql = lotCloseUpdateSql('sold', false);
    expect(sql).toMatch(/UPDATE mazadtn\.lots/i);
    expect(sql).toMatch(/SET status = 'sold'/i);
    expect(sql).toMatch(/WHERE id = ANY\(\$1::uuid\[\]\)/i);
    expect(sql).not.toMatch(/ends_at = s\.ends_at/i);
    expect(sql).not.toMatch(/FROM mazadtn\.sales/i);
  });

  it('flag ON: aligne ends_at sur sales.ends_at (jointure)', () => {
    const sql = lotCloseUpdateSql('sold', true);
    expect(sql).toMatch(/ends_at = s\.ends_at/i);
    expect(sql).toMatch(/FROM mazadtn\.sales s/i);
    expect(sql).toMatch(/l\.sale_id = s\.id/i);
    expect(sql).toMatch(/l\.id = ANY\(\$1::uuid\[\]\)/i);
  });

  it('fonctionne pour unsold aussi', () => {
    expect(lotCloseUpdateSql('unsold', false)).toMatch(/SET status = 'unsold'/i);
    expect(lotCloseUpdateSql('unsold', true)).toMatch(/SET status = 'unsold', ends_at = s\.ends_at/i);
  });

  it('lotCloseSyncEndsAtEnabled lit le flag (OFF par défaut)', () => {
    delete process.env.LOT_CLOSE_SYNC_ENDS_AT;
    expect(lotCloseSyncEndsAtEnabled()).toBe(false);
    process.env.LOT_CLOSE_SYNC_ENDS_AT = 'true';
    expect(lotCloseSyncEndsAtEnabled()).toBe(true);
    process.env.LOT_CLOSE_SYNC_ENDS_AT = 'false';
    expect(lotCloseSyncEndsAtEnabled()).toBe(false);
  });

  it('targetStatus est un littéral fixe (pas d\'injection)', () => {
    // L'API n'accepte que 'sold' | 'unsold' (type), valeurs constantes.
    const sold = lotCloseUpdateSql('sold', true);
    const unsold = lotCloseUpdateSql('unsold', true);
    expect(sold).toContain("'sold'");
    expect(unsold).toContain("'unsold'");
  });
});
