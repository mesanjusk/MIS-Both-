/*
 * Collection consolidation (December 2026 duplicate audit).
 *
 * Production is at the MongoDB provider's collection cap. This script moves
 * small, overlapping collections into shared ones and retires collections
 * nothing reads any more.
 *
 *   lookups     <- customergroups, usergroups, " taskgroups" (leading space,
 *                  from the old model name), taskgroups, priorities,
 *                  payment_modes
 *   audit_logs  <- operationsAuditLogs, socialAuditLogs, whatsappActionLogs
 *   retired     -> vendorworks (folded into production_jobs), oauthstates
 *                  (states now live on Users), inboundwebhookevents (queue
 *                  lives in app_settings)
 *
 * The server also copies the lookup and audit-log rows itself on its first
 * start after deploy (services/collectionConsolidationService.js), so --apply
 * is optional. This script is for reporting, indexes, and the later cleanup.
 *
 * Steps, each opt-in. Take a backup first (npm run backup:db).
 *
 *   node scripts/migrate-collection-consolidation.js
 *       Report only: counts per source and target. Writes nothing.
 *
 *   node scripts/migrate-collection-consolidation.js --drop-retired
 *       Drop the three retired collections. vendorworks is dropped only if
 *       production_jobs holds at least as many migrated rows. Run this FIRST
 *       if the database is at its collection cap, so `lookups` and
 *       `audit_logs` can be created.
 *
 *   node scripts/migrate-collection-consolidation.js --apply
 *       Copy every source row into its target, keeping _id and all fields
 *       and adding the type key (lookupType / logKind). Upserts by _id, so it
 *       is safe to re-run — run it once before deploying the code and once
 *       right after, to pick up anything written in between. Sources are
 *       left untouched.
 *
 *   node scripts/migrate-collection-consolidation.js --indexes
 *       Create the indexes the new models declare (production runs with
 *       autoIndex off).
 *
 *   node scripts/migrate-collection-consolidation.js --drop-sources
 *       Drop the old source collections, but only those whose every _id is
 *       present in the target. Do this after the deploy has been checked.
 */

require('dotenv').config();
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');
const DROP_RETIRED = process.argv.includes('--drop-retired');
const DROP_SOURCES = process.argv.includes('--drop-sources');
const INDEXES = process.argv.includes('--indexes');
const MONGO_URI = process.env.MONGO_URI;

const MOVES = [
  { target: 'lookups', key: 'lookupType', value: 'customergroup', source: 'customergroups' },
  { target: 'lookups', key: 'lookupType', value: 'usergroup', source: 'usergroups' },
  { target: 'lookups', key: 'lookupType', value: 'taskgroup', source: ' taskgroups' },
  { target: 'lookups', key: 'lookupType', value: 'taskgroup', source: 'taskgroups' },
  { target: 'lookups', key: 'lookupType', value: 'priority', source: 'priorities' },
  { target: 'lookups', key: 'lookupType', value: 'payment_mode', source: 'payment_modes' },
  { target: 'audit_logs', key: 'logKind', value: 'operations', source: 'operationsAuditLogs' },
  { target: 'audit_logs', key: 'logKind', value: 'social', source: 'socialAuditLogs' },
  { target: 'audit_logs', key: 'logKind', value: 'whatsapp_action', source: 'whatsappActionLogs' },
];

const RETIRED = ['vendorworks', 'oauthstates', 'inboundwebhookevents'];

const INDEX_MODELS = [
  'customergroup', 'usergroup', 'taskgroup', 'priority', 'payment_mode',
  'operationsAuditLog', 'SocialAuditLog', 'WhatsAppActionLog',
];

async function main() {
  if (!MONGO_URI) {
    console.error('MONGO_URI is not set. Nothing was changed.');
    process.exit(1);
  }
  await mongoose.connect(MONGO_URI);
  const db = mongoose.connection.db;
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  console.log(`Collections in database: ${existing.size}`);
  console.log(`Mode: ${[APPLY && 'apply', DROP_RETIRED && 'drop-retired', INDEXES && 'indexes', DROP_SOURCES && 'drop-sources'].filter(Boolean).join(', ') || 'report only'}\n`);

  // ── Retired collections ─────────────────────────────────────────────────
  for (const name of RETIRED) {
    if (!existing.has(name)) { console.log(`retired  ${name}: not present`); continue; }
    const count = await db.collection(name).countDocuments();
    let safe = true;
    let note = '';
    if (name === 'vendorworks' && count > 0) {
      const migrated = await db.collection('production_jobs')
        .countDocuments({ createdBy: 'migrate-vendorwork-to-productionjob' });
      safe = migrated >= count;
      note = ` (production_jobs from migration: ${migrated}${safe ? '' : ' — run migrate:vendorwork-to-productionjob first'})`;
    }
    console.log(`retired  ${name}: ${count} rows${note}`);
    if (DROP_RETIRED && safe) {
      await db.collection(name).drop();
      existing.delete(name);
      console.log(`         dropped ${name}`);
    }
  }
  console.log('');

  // ── Copies ──────────────────────────────────────────────────────────────
  for (const move of MOVES) {
    if (!existing.has(move.source)) { console.log(`copy     "${move.source}": not present`); continue; }
    const source = db.collection(move.source);
    const target = db.collection(move.target);
    const sourceCount = await source.countDocuments();
    const present = await target.countDocuments({ [move.key]: move.value });
    console.log(`copy     "${move.source}" (${sourceCount}) -> ${move.target} [${move.key}=${move.value}] (now ${present})`);

    if (APPLY && sourceCount > 0) {
      const ops = [];
      for await (const doc of source.find({})) {
        ops.push({
          replaceOne: {
            filter: { _id: doc._id },
            replacement: { ...doc, [move.key]: move.value },
            upsert: true,
          },
        });
        if (ops.length === 500) await target.bulkWrite(ops.splice(0), { ordered: false });
      }
      if (ops.length) await target.bulkWrite(ops, { ordered: false });
      console.log(`         copied; ${move.target} [${move.value}] now ${await target.countDocuments({ [move.key]: move.value })}`);
    }

    if (DROP_SOURCES) {
      const ids = await source.distinct('_id');
      const found = await target.countDocuments({ _id: { $in: ids } });
      if (found === ids.length) {
        await source.drop();
        existing.delete(move.source);
        console.log(`         all ${ids.length} rows present in ${move.target}; dropped "${move.source}"`);
      } else {
        console.log(`         NOT dropped: only ${found}/${ids.length} rows found in ${move.target} — run --apply`);
      }
    }
  }

  // ── Indexes ─────────────────────────────────────────────────────────────
  if (INDEXES) {
    console.log('');
    for (const file of INDEX_MODELS) {
      const Model = require(`../src/repositories/${file}`);
      await Model.createIndexes();
      console.log(`indexes  ${Model.modelName} on ${Model.collection.collectionName}`);
    }
  }

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('Consolidation failed:', err.message);
  try { await mongoose.disconnect(); } catch { /* already closed */ }
  process.exit(1);
});
