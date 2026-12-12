/**
 * Copies rows from the old small collections into the shared `lookups` and
 * `audit_logs` collections the first time the server starts after the
 * December 2026 consolidation is deployed, so the deploy does not depend on
 * someone running the migration script beforehand.
 *
 * Copy only — every source collection is left exactly as it was, so a
 * rollback to the previous code still finds its data. Rows are inserted with
 * $setOnInsert keyed on _id: anything already in the target (including edits
 * made after the deploy) is never overwritten.
 *
 * Each source is copied once. A marker in app_settings records it, so a row
 * deleted from the new collection later is not brought back on the next
 * restart. scripts/migrate-collection-consolidation.js remains the tool for
 * reporting, indexes and, eventually, dropping the old collections.
 */
const mongoose = require('mongoose');
const logger = require('../utils/logger');

const MARKER_KEY = 'system_collection_consolidation_2026_12';

const MOVES = [
  { target: 'lookups', key: 'lookupType', value: 'customergroup', source: 'customergroups' },
  { target: 'lookups', key: 'lookupType', value: 'usergroup', source: 'usergroups' },
  // The old Taskgroup model was registered as " Taskgroup" (leading space).
  { target: 'lookups', key: 'lookupType', value: 'taskgroup', source: ' taskgroups' },
  { target: 'lookups', key: 'lookupType', value: 'taskgroup', source: 'taskgroups' },
  { target: 'lookups', key: 'lookupType', value: 'priority', source: 'priorities' },
  { target: 'lookups', key: 'lookupType', value: 'payment_mode', source: 'payment_modes' },
  { target: 'audit_logs', key: 'logKind', value: 'operations', source: 'operationsAuditLogs' },
  { target: 'audit_logs', key: 'logKind', value: 'social', source: 'socialAuditLogs' },
  { target: 'audit_logs', key: 'logKind', value: 'whatsapp_action', source: 'whatsappActionLogs' },
];

// Unread since this release: OAuth states live on Users (10-minute TTL) and
// the webhook queue lives in app_settings. Dropped ONLY if the database
// refuses to create a new collection because it is at its collection cap.
const DISPOSABLE_WHEN_AT_CAP = ['oauthstates', 'inboundwebhookevents'];

function isCollectionLimitError(err) {
  const message = String(err?.errmsg || err?.message || '');
  return /collection/i.test(message) && /(limit|already using|too many|maximum)/i.test(message);
}

async function copySource(db, move) {
  const source = db.collection(move.source);
  const target = db.collection(move.target);
  let copied = 0;
  let ops = [];
  const flush = async () => {
    if (!ops.length) return;
    const result = await target.bulkWrite(ops, { ordered: false });
    copied += result.upsertedCount || 0;
    ops = [];
  };
  for await (const doc of source.find({})) {
    const { _id, ...rest } = doc;
    ops.push({
      updateOne: {
        filter: { _id },
        update: { $setOnInsert: { ...rest, [move.key]: move.value } },
        upsert: true,
      },
    });
    if (ops.length === 500) await flush();
  }
  await flush();
  return copied;
}

async function ensureTargetCollections(db, existing) {
  const targets = [...new Set(MOVES.map((m) => m.target))].filter((name) => !existing.has(name));
  for (const name of targets) {
    try {
      await db.createCollection(name);
      existing.add(name);
    } catch (err) {
      if (err?.codeName === 'NamespaceExists' || err?.code === 48) { existing.add(name); continue; }
      if (!isCollectionLimitError(err)) throw err;

      logger.warn({ collection: name, err: err.message }, '[consolidation] collection cap reached; dropping unread legacy collections to make room');
      for (const disposable of DISPOSABLE_WHEN_AT_CAP) {
        if (!existing.has(disposable)) continue;
        await db.collection(disposable).drop();
        existing.delete(disposable);
        logger.warn({ collection: disposable }, '[consolidation] dropped unread legacy collection');
      }
      await db.createCollection(name);
      existing.add(name);
    }
  }
}

/**
 * @returns {Promise<{ complete: boolean, copied: Record<string, number> }>}
 *   complete is false if any source could not be copied; callers that write
 *   to the new collections at startup (e.g. seeding user groups) should skip
 *   their write so it cannot collide with rows copied on a later attempt.
 */
async function ensureConsolidatedCollections() {
  const db = mongoose.connection.db;
  const settings = db.collection('app_settings');
  const marker = (await settings.findOne({ key: MARKER_KEY }))?.value || {};
  const done = marker.sources || {};

  const pending = MOVES.filter((move) => !done[move.source]);
  if (!pending.length) return { complete: true, copied: {} };

  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  const copied = {};
  let complete = true;

  await ensureTargetCollections(db, existing);

  for (const move of pending) {
    try {
      copied[move.source] = existing.has(move.source) ? await copySource(db, move) : 0;
      await settings.updateOne(
        { key: MARKER_KEY },
        {
          $set: { [`value.sources.${move.source}`]: { copied: copied[move.source], at: new Date() } },
          $setOnInsert: { key: MARKER_KEY, description: 'Collection consolidation (Dec 2026): sources already copied' },
        },
        { upsert: true }
      );
    } catch (err) {
      complete = false;
      logger.error({ source: move.source, target: move.target, err: err.message }, '[consolidation] copy failed; will retry on next start');
    }
  }

  return { complete, copied };
}

module.exports = { ensureConsolidatedCollections, isCollectionLimitError, MOVES, MARKER_KEY };
