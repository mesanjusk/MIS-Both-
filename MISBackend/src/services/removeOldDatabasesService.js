// One-time clean-up, approved by the owner on 26 Dec 2026: removes the two unused
// databases `SK2026` and `kanwalkards` so the full cluster (500 of 500 collections)
// has room again. The Kanwal Cards website uses `KanwalCards`, which is not touched.
//
// - Only the collections listed here are dropped, by exact name.
// - Everything is checked first. An unknown collection or more records than
//   expected means the database is in use after all, and nothing in it is removed.
// - Records, collection options and indexes are copied to
//   MISSK.removed_databases_backup and read back before anything with records goes.
// The log holds names and counts only, never record contents.

const logger = require('../utils/logger');

const BACKUP = 'removed_databases_backup';

// The empty one goes first: a full cluster cannot create the backup collection.
const OLD_DATABASES = [
  { name: 'SK2026', maxRecords: 0, collections: ['Auto'] },
  {
    name: 'kanwalkards',
    maxRecords: 2,
    collections: ['activitylogs', 'blogs', 'businessprofiles', 'categories', 'collections', 'contactmessages', 'faqs',
      'galleries', 'inquiries', 'media', 'products', 'seos', 'socialmedias', 'testimonials', 'themes', 'users', 'websitesettings'],
  },
];

async function inspect(db, expected) {
  const found = await db.listCollections().toArray();
  const unknown = found.filter((c) => c.type !== 'collection' || !expected.collections.includes(c.name)).map((c) => c.name);
  if (unknown.length) throw new Error(`unexpected collections: ${unknown.join(', ')}`);
  const collections = [];
  let records = 0;
  for (const { name, options } of found) {
    const documents = await db.collection(name).find({}).limit(expected.maxRecords + 1).toArray();
    records += documents.length;
    if (records > expected.maxRecords) throw new Error(`more than ${expected.maxRecords} records`);
    collections.push({ name, options: options || {}, indexes: await db.collection(name).indexes(), documents });
  }
  return { collections, records };
}

async function backUp(store, database, { collections, records }) {
  // Index and option keys may hold dots or dollar signs, so they are kept as text.
  const entry = {
    database, records, savedAt: new Date(), reason: 'Unused; removed to free collection space',
    collections: collections.map((c) => ({
      name: c.name, options: JSON.stringify(c.options), indexes: JSON.stringify(c.indexes), documents: c.documents,
    })),
  };
  const { insertedId } = await store.insertOne(entry, { writeConcern: { w: 'majority' } });
  const saved = await store.findOne({ _id: insertedId });
  const ids = (list) => list.flatMap((c) => c.documents.map((d) => `${c.name}/${d._id}`)).sort().join();
  if (!saved || saved.collections.length !== collections.length || ids(saved.collections) !== ids(collections)) {
    throw new Error('the backup could not be read back');
  }
}

async function removeOldDatabase(connection, expected) {
  const main = connection.db.databaseName;
  if (expected.name === main) throw new Error('this is the database MIS uses');
  const db = connection.getClient().db(expected.name);
  const contents = await inspect(db, expected);
  if (!contents.collections.length) return { database: expected.name, removed: 0, records: 0 };
  if (contents.records) await backUp(connection.db.collection(BACKUP), expected.name, contents);
  for (const { name } of contents.collections) await db.collection(name).drop();
  const left = (await db.listCollections({}, { nameOnly: true }).toArray()).length;
  return { database: expected.name, removed: contents.collections.length, records: contents.records, left };
}

async function removeOldDatabases(connection, list = OLD_DATABASES) {
  const results = [];
  for (const expected of list) {
    try {
      const result = await removeOldDatabase(connection, expected);
      results.push(result);
      logger.info(result, result.removed ? '[old-databases] removed' : '[old-databases] already gone');
    } catch (err) {
      results.push({ database: expected.name, error: err.message });
      logger.warn({ database: expected.name, err: err.message }, '[old-databases] stopped, not removed');
    }
  }
  return results;
}

module.exports = { removeOldDatabases, OLD_DATABASES, BACKUP };
