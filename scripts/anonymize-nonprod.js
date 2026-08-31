#!/usr/bin/env node
/**
 * Phase 0.5 — Anonymisation DEV/PREPROD (fail-closed).
 *
 * Rend une copie de données PROD exploitable hors-PROD SANS exposer de PII ni déclencher
 * de communication réelle. Transformations DÉTERMINISTES (les jointures sont préservées :
 * même entrée → même sortie), secrets neutralisés, sinks forcés OFF.
 *
 * SÉCURITÉ (triple garde) :
 *   1. NODE_ENV=production            → ABORT.
 *   2. ANONYMIZE_TARGET_ENV ∉ {dev,preprod} → ABORT.
 *   3. ANONYMIZE_CONFIRM != 'yes'     → ABORT (garde explicite).
 *   + heuristique : si DB_HOST contient 'prod' → ABORT.
 *
 * DRY-RUN par défaut : n'écrit RIEN sauf si --apply est passé.
 *   node scripts/anonymize-nonprod.js            # simulation (compte les lignes)
 *   ANONYMIZE_TARGET_ENV=preprod ANONYMIZE_CONFIRM=yes node scripts/anonymize-nonprod.js --apply
 *
 * NE DÉTRUIT PAS les données transactionnelles (montants, statuts, dates, FKs) :
 * seule la PII directe est masquée, de façon déterministe.
 */
'use strict';

const crypto = require('crypto');

function det(prefix, seed, len = 12) {
  const h = crypto.createHash('sha256').update(String(seed || '')).digest('hex');
  return `${prefix}${h.slice(0, len)}`;
}

async function main() {
  const APPLY = process.argv.includes('--apply');
  const SCHEMA = process.env.DB_SCHEMA || 'mazadtn';

  // ── Gardes fail-closed ──
  const nodeEnv = (process.env.NODE_ENV || '').toLowerCase();
  const target = (process.env.ANONYMIZE_TARGET_ENV || '').toLowerCase();
  const confirm = (process.env.ANONYMIZE_CONFIRM || '').toLowerCase();
  const dbHost = process.env.DB_HOST || '';

  if (nodeEnv === 'production' || nodeEnv === 'prod') {
    console.error('ABORT: NODE_ENV=production — anonymisation interdite en PROD.');
    process.exit(2);
  }
  if (!['dev', 'preprod'].includes(target)) {
    console.error(
      "ABORT: ANONYMIZE_TARGET_ENV doit valoir 'dev' ou 'preprod' (garde explicite).",
    );
    process.exit(2);
  }
  if (confirm !== 'yes') {
    console.error("ABORT: ANONYMIZE_CONFIRM='yes' requis (garde explicite).");
    process.exit(2);
  }
  if (/prod/i.test(dbHost)) {
    console.error(`ABORT: DB_HOST ("${dbHost}") ressemble à une base PROD.`);
    process.exit(2);
  }

  const { Client } = require('pg');
  const client = new Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  });
  await client.connect();

  const q = (sql, params) => client.query(sql, params);
  const log = (...a) => console.log(...a);
  log(
    `Anonymisation ${APPLY ? 'APPLIQUÉE' : '(DRY-RUN)'} — schéma ${SCHEMA}, target=${target}`,
  );

  // Transformations PII déterministes. Chaque bloc est tolérant (table/colonne peut manquer).
  const steps = [
    {
      name: 'users.email/phone/names/address',
      count: `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.users`,
      apply: `UPDATE ${SCHEMA}.users SET
                email = 'user+' || substr(md5(id::text),1,12) || '@example.invalid',
                phone = CASE WHEN phone IS NULL THEN NULL ELSE '+2160000' || substr(md5(id::text),1,4) END,
                phone_mobile = CASE WHEN phone_mobile IS NULL THEN NULL ELSE '+2160000' || substr(md5(id::text||'m'),1,4) END,
                phone_landline = CASE WHEN phone_landline IS NULL THEN NULL ELSE '+2160000' || substr(md5(id::text||'l'),1,4) END,
                first_name = 'Prenom' || substr(md5(id::text),1,6),
                last_name = 'Nom' || substr(md5(id::text||'n'),1,6),
                postal_address = CASE WHEN postal_address IS NULL THEN NULL ELSE 'Adresse anonymisee' END
              WHERE email NOT LIKE '%@example.invalid'`,
    },
    {
      name: 'users.reset/verification tokens',
      count: `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.users`,
      apply: `UPDATE ${SCHEMA}.users SET
                email_verification_token = NULL,
                password_reset_token = NULL,
                phone_verification_code = NULL`,
    },
    {
      name: 'sellers.company/tax/manager/address',
      count: `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.sellers`,
      apply: `UPDATE ${SCHEMA}.sellers SET
                email = CASE WHEN email IS NULL THEN NULL ELSE 'seller+' || substr(md5(id::text),1,12) || '@example.invalid' END,
                tax_id = CASE WHEN tax_id IS NULL THEN NULL ELSE 'MF' || substr(md5(id::text),1,10) END,
                manager_first_name = CASE WHEN manager_first_name IS NULL THEN NULL ELSE 'Gerant' || substr(md5(id::text),1,6) END,
                manager_last_name = CASE WHEN manager_last_name IS NULL THEN NULL ELSE 'Nom' || substr(md5(id::text||'g'),1,6) END,
                address = CASE WHEN address IS NULL THEN NULL ELSE 'Adresse anonymisee' END,
                tax_card_url = NULL
              WHERE true`,
    },
    {
      name: 'payments winner PII',
      count: `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.payments`,
      apply: `UPDATE ${SCHEMA}.payments SET
                winner_email = CASE WHEN winner_email IS NULL THEN NULL ELSE 'winner+' || substr(md5(id::text),1,12) || '@example.invalid' END,
                winner_name = CASE WHEN winner_name IS NULL THEN NULL ELSE 'Acheteur' || substr(md5(id::text),1,6) END
              WHERE true`,
    },
    {
      name: 'secrets app_settings (SMTP/Twilio/Brevo/Meta/Google/OAuth/webhook)',
      count: `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.app_settings
              WHERE key ~* '(smtp|twilio|brevo|api_key|secret|token|password|oauth|webhook|meta|google|client_secret)'`,
      apply: `UPDATE ${SCHEMA}.app_settings
                SET value = '__NEUTRALIZED_NONPROD__'
              WHERE key ~* '(smtp|twilio|brevo|api_key|secret|token|password|oauth|webhook|meta|google|client_secret)'`,
    },
    {
      name: 'force sinks OFF (email/sms/externalCalls)',
      count: `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.app_settings
              WHERE key IN ('email.enabled','sms.enabled','growth.externalCalls.enabled','EMAIL_SEND_ENABLED')`,
      apply: `UPDATE ${SCHEMA}.app_settings SET value = 'false'
              WHERE key IN ('email.enabled','sms.enabled','growth.externalCalls.enabled','EMAIL_SEND_ENABLED')`,
    },
    {
      name: 'attribution/identity PII (reset des données de tracking)',
      count: `SELECT COUNT(*)::int AS n FROM ${SCHEMA}.growth_identity_link`,
      apply: `TRUNCATE ${SCHEMA}.growth_identity_link`,
    },
  ];

  let ok = 0;
  for (const s of steps) {
    try {
      const c = await q(s.count).catch(() => ({ rows: [{ n: 'n/a' }] }));
      const n = c.rows?.[0]?.n;
      if (APPLY) {
        const r = await q(s.apply);
        log(`  ✓ ${s.name} — ${r.rowCount} ligne(s) modifiée(s)`);
      } else {
        log(`  • ${s.name} — ${n} ligne(s) candidate(s) (dry-run, non modifié)`);
      }
      ok++;
    } catch (e) {
      log(`  ! ${s.name} — ignoré (${e.message})`);
    }
  }

  log(`Terminé : ${ok}/${steps.length} étapes ${APPLY ? 'appliquées' : 'simulées'}.`);
  if (!APPLY)
    log('DRY-RUN : aucune donnée modifiée. Relancer avec --apply pour exécuter.');
  await client.end();
}

main().catch((e) => {
  console.error('Erreur:', e.message);
  process.exit(1);
});
