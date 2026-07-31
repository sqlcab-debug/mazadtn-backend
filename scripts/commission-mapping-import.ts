/**
 * Sprint A.2 — Import du mapping catégorie → règle VALIDÉ humainement.
 *
 * N'importe QUE les lignes validées (colonne `final_rule_id` renseignée dans le
 * CSV revu). Idempotent (ON CONFLICT(category_id) DO UPDATE). Journalise tout.
 * NE s'exécute PAS automatiquement — lancé manuellement après validation :
 *
 *   DB_HOST=... DB_PORT=... DB_USER=... DB_PASSWORD=... DB_NAME=... \
 *   npx ts-node scripts/commission-mapping-import.ts ./commission-mapping-review.csv
 *
 * Format CSV attendu (en-tête) : au minimum `category_uuid` et `final_rule_id`
 * (la colonne `final_rule_id` est remplie par le validateur ; vide = ignoré).
 */
import { Client } from 'pg';
import * as fs from 'fs';

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1).map((line) => {
    // CSV simple (pas de virgule dans les champs hors guillemets)
    const cells = line.split(',');
    const row: Record<string, string> = {};
    header.forEach((h, i) => (row[h] = (cells[i] ?? '').trim()));
    return row;
  });
}

async function main() {
  const csvPath = process.argv[2];
  if (!csvPath) throw new Error('Usage: ts-node commission-mapping-import.ts <review.csv>');
  const rows = parseCsv(fs.readFileSync(csvPath, 'utf8'));

  const client = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });
  await client.connect();

  let imported = 0;
  let skipped = 0;
  let invalid = 0;
  const actor = process.env.IMPORT_ACTOR || 'mapping-import';

  for (const r of rows) {
    const catId = r['category_uuid'];
    const ruleId = r['final_rule_id']; // SEULES les lignes validées ont ce champ rempli
    if (!ruleId) {
      skipped++;
      continue;
    }
    if (!/^[0-9a-f-]{36}$/i.test(catId) || !/^\d+$/.test(ruleId)) {
      console.error(`[INVALID] category_uuid=${catId} final_rule_id=${ruleId}`);
      invalid++;
      continue;
    }
    // garde-fou : la règle doit exister et être active
    const rule = await client.query(
      'SELECT id FROM mazadtn.pricing_rules WHERE id = $1 AND is_active = true',
      [Number(ruleId)],
    );
    if (rule.rowCount === 0) {
      console.error(`[INVALID] règle ${ruleId} inexistante/inactive (cat ${catId})`);
      invalid++;
      continue;
    }
    // idempotent : upsert par category_id
    await client.query(
      `INSERT INTO mazadtn.commission_category_mapping (category_id, pricing_rule_id, created_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (category_id) DO UPDATE SET pricing_rule_id = EXCLUDED.pricing_rule_id`,
      [catId, Number(ruleId), actor],
    );
    console.log(`[IMPORT] cat ${catId} → rule ${ruleId}`);
    imported++;
  }

  console.log(`\n=== IMPORT TERMINÉ === imported=${imported} skipped(non validé)=${skipped} invalid=${invalid} total=${rows.length}`);
  await client.end();
}

main().catch((e) => {
  console.error('IMPORT FATAL', e);
  process.exit(1);
});
