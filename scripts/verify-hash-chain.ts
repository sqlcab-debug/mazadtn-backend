#!/usr/bin/env ts-node
/**
 * P0-11 — Outil de vérification des chaînes de hachage d'intégrité (READ ONLY).
 *
 * Vérifie deux chaînes en recomputant les hashes avec les formules EXACTES des
 * services (aucune écriture en base) :
 *   1. activity_logs       — chaîne globale linéaire
 *      current_hash = SHA256(prev | payload_hash | action | entity_id | actor_id)
 *   2. legal_documents     — chaîne par vente (sale_id)
 *      current_hash = SHA256((prev ?? 'genesis') | canonicalJson(immutable_snapshot))
 *
 * Signale le premier maillon cassé de chaque chaîne. Exit 0 si tout valide,
 * 1 si une rupture est détectée, 2 en cas d'erreur d'exécution.
 *
 * Usage :
 *   DB_HOST=... DB_USER=... DB_PASSWORD=... DB_NAME=... \
 *     node -r ts-node/register -r tsconfig-paths/register \
 *     scripts/verify-hash-chain.ts [--limit=10000]
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as crypto from 'crypto';

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

/** Sérialisation JSON canonique (clés triées) — miroir des services. */
function canonicalJson(obj: any): string {
  if (obj === null || obj === undefined) return JSON.stringify(obj);
  if (typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) {
    return '[' + obj.map((x) => canonicalJson(x)).join(',') + ']';
  }
  const sorted = Object.keys(obj)
    .sort()
    .map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k]))
    .join(',');
  return '{' + sorted + '}';
}

function activityCurrentHash(
  prev: string | null,
  payloadHash: string,
  action: string,
  entityId: string | null,
  actorId: string | null,
): string {
  return sha256Hex(
    [prev || '', payloadHash, action, entityId || '', actorId || ''].join('|'),
  );
}

function legalCurrentHash(prev: string | null, snapshot: any): string {
  return sha256Hex((prev ?? 'genesis') + '|' + canonicalJson(snapshot));
}

async function verifyActivityLogs(ds: DataSource, limit: number) {
  const rows = await ds.query(
    `SELECT id, action, entity_id, actor_id, previous_hash, current_hash, payload_hash
       FROM mazadtn.activity_logs
      WHERE current_hash IS NOT NULL
      ORDER BY created_at ASC, id ASC
      LIMIT $1`,
    [limit],
  );
  let prev: string | null = null;
  for (const r of rows) {
    if (r.previous_hash !== prev) {
      return { chain: 'activity_logs', valid: false, checked: rows.length, brokenId: r.id, reason: 'linkage' };
    }
    const expected = activityCurrentHash(prev, r.payload_hash, r.action, r.entity_id, r.actor_id);
    if (expected !== r.current_hash) {
      return { chain: 'activity_logs', valid: false, checked: rows.length, brokenId: r.id, reason: 'current_hash' };
    }
    prev = r.current_hash;
  }
  return { chain: 'activity_logs', valid: true, checked: rows.length };
}

async function verifyLegalDocuments(ds: DataSource) {
  const sales = await ds.query(
    `SELECT DISTINCT sale_id FROM mazadtn.legal_documents WHERE sale_id IS NOT NULL`,
  );
  let totalChecked = 0;
  for (const { sale_id } of sales) {
    const docs = await ds.query(
      `SELECT id, document_number, previous_hash, current_hash, immutable_snapshot
         FROM mazadtn.legal_documents
        WHERE sale_id = $1
        ORDER BY created_at ASC, id ASC`,
      [sale_id],
    );
    let prev: string | null = null;
    for (const d of docs) {
      totalChecked++;
      if (d.previous_hash !== prev) {
        return { chain: 'legal_documents', valid: false, checked: totalChecked, brokenId: d.id, sale: sale_id, reason: 'linkage' };
      }
      if (d.immutable_snapshot && d.current_hash) {
        const expected = legalCurrentHash(prev, d.immutable_snapshot);
        if (expected !== d.current_hash) {
          return { chain: 'legal_documents', valid: false, checked: totalChecked, brokenId: d.id, sale: sale_id, reason: 'current_hash' };
        }
      }
      prev = d.current_hash;
    }
  }
  return { chain: 'legal_documents', valid: true, checked: totalChecked };
}

async function main() {
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? parseInt(limitArg.split('=')[1], 10) : 10_000;

  const ds = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT || '5432', 10),
    username: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    schema: process.env.DB_SCHEMA || 'mazadtn',
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  });
  await ds.initialize();
  try {
    const results = [await verifyActivityLogs(ds, limit), await verifyLegalDocuments(ds)];
    let allValid = true;
    for (const r of results) {
      if (r.valid) {
        console.log(`✅ ${r.chain}: VALID (${r.checked} maillons vérifiés)`);
      } else {
        allValid = false;
        console.error(
          `❌ ${r.chain}: CASSÉE — premier maillon=${(r as any).brokenId} ` +
            `raison=${(r as any).reason}${(r as any).sale ? ` sale=${(r as any).sale}` : ''}`,
        );
      }
    }
    process.exitCode = allValid ? 0 : 1;
  } finally {
    await ds.destroy();
  }
}

main().catch((e) => {
  console.error('[verify-hash-chain] ERREUR:', e?.message ?? e);
  process.exit(2);
});
