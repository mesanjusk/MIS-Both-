'use strict';

// Read-only index and size inventory for the SanjuSK website integration.
//
// Production runs with autoIndex off, so the indexes a Mongoose model declares
// (for example the unique Mobile_number index on customers) may not exist in
// the live database. Before any additive unique index is planned, this report
// shows what the live collections actually have, next to their sizes.
//
// Safety: only listCollections, listIndexes and collStats-style reads. Index
// key names and option flags are reported; no document contents are read.

const WATCHED = ['itemgroups', 'items', 'ratecards', 'customers', 'orders',
  'websiteorders', 'users', 'transactions', 'accounts', 'productionjobs'];

// Collections the website app also defines. Their presence in the MIS database
// would mean a website process has already written here.
const WEBSITE_ONLY = ['listings', 'commerceorders', 'design_documents', 'design_revisions',
  'design_templates', 'assets', 'production_jobs', 'order_events', 'payments', 'roles'];

function describeIndex(index) {
  const flags = {};
  for (const key of ['unique', 'sparse', 'partialFilterExpression', 'expireAfterSeconds']) {
    if (index[key] !== undefined) flags[key] = index[key];
  }
  return { name: index.name, key: index.key, ...flags };
}

async function collectionSize(db, name) {
  try {
    const stats = await db.command({ collStats: name, scale: 1 });
    return { count: stats.count, sizeBytes: stats.size, avgObjBytes: stats.avgObjSize || 0,
      storageBytes: stats.storageSize, indexBytes: stats.totalIndexSize };
  } catch (error) {
    // collStats can be refused to a read-only user; counts still work.
    return { count: await db.collection(name).estimatedDocumentCount(), statsUnavailable: true };
  }
}

async function inventoryDatabaseIndexes(db, { watched = WATCHED } = {}) {
  const present = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  const collections = {};
  for (const name of watched) {
    if (!present.has(name)) { collections[name] = null; continue; }
    const indexes = await db.collection(name).listIndexes().toArray();
    collections[name] = { ...(await collectionSize(db, name)), indexes: indexes.map(describeIndex) };
  }
  return {
    generatedAt: new Date().toISOString(),
    database: db.databaseName,
    totalCollections: present.size,
    collections,
    websiteCollectionsFoundInThisDatabase: WEBSITE_ONLY.filter((name) => present.has(name)),
  };
}

module.exports = { inventoryDatabaseIndexes, describeIndex, WATCHED, WEBSITE_ONLY };
