// Read-only start-up check: how close the MongoDB cluster is to its collection
// limit. A full cluster refuses every new collection, so a feature that needs
// one looks saved in code but fails for staff. This says so in the server log,
// with names and counts only. Nothing is created, changed or deleted.

const logger = require('../utils/logger');

const COLLECTION_LIMIT = 500; // shared Atlas clusters
const NEARLY_FULL = 450;
const NAMES_PER_LINE = 60;

const namesOf = async (db) => (await db.listCollections({}, { nameOnly: true }).toArray())
  .filter((c) => c.type !== 'view' && !c.name.startsWith('system.')).map((c) => c.name).sort();

/** `expected` are the collections MIS uses; `missing` are the ones that do not exist yet. */
async function readDatabaseRoom(connection, expected = []) {
  const client = connection.getClient();
  const main = connection.db.databaseName;
  let names = [main];
  let complete = true;
  try {
    const { databases } = await client.db('admin').command({ listDatabases: 1, nameOnly: true });
    names = databases.map((d) => d.name).filter((n) => !['admin', 'local', 'config'].includes(n));
  } catch {
    complete = false; // this login may only see its own database
  }
  const databases = [];
  for (const name of names) {
    const db = client.db(name);
    try {
      const collections = await namesOf(db);
      const { objects = 0, dataSize = 0 } = await db.command({ dbStats: 1 }).catch(() => ({}));
      databases.push({ name, count: collections.length, documents: objects, mb: Math.round(dataSize / 1048576), collections });
    } catch {
      complete = false;
    }
  }
  const here = new Set(databases.find((d) => d.name === main)?.collections);
  return {
    database: main, limit: COLLECTION_LIMIT, complete,
    total: databases.reduce((sum, d) => sum + d.count, 0),
    missing: [...new Set(expected)].filter((n) => !here.has(n)).sort(),
    databases,
  };
}

// Orders customers placed on sanjusk.in, which lives in this same database.
const WEBSITE_ORDERS = ['web_cart_orders', 'web_commerceorders', 'websiteorders'];
async function websiteOrderCounts(db) {
  const recent = { createdAt: { $gte: new Date(Date.now() - 45 * 86400000) } };
  const rows = await Promise.all(WEBSITE_ORDERS.map(async (name) => [name, { all: await db.collection(name).countDocuments({}), last45Days: await db.collection(name).countDocuments(recent) }]));
  return Object.fromEntries(rows);
}

async function reportDatabaseRoom(connection) {
  try {
    logger.info(await websiteOrderCounts(connection.db), '[website-orders] counts');
    const expected = Object.values(connection.models).map((m) => m.collection.name);
    const room = await readDatabaseRoom(connection, expected);
    const full = room.total >= room.limit;
    const summary = {
      database: room.database, total: room.total, limit: room.limit, complete: room.complete, missing: room.missing,
      databases: room.databases.map(({ name, count, documents, mb }) => ({ name, count, documents, mb })),
    };
    logger[full ? 'warn' : 'info'](summary, `[database-room] ${room.total} of ${room.limit} collections used${full ? '. No new collection can be created' : ''}`);
    if (room.total < NEARLY_FULL) return;
    for (const { name, collections } of room.databases) {
      for (let i = 0; i < collections.length; i += NAMES_PER_LINE) {
        logger.info({ database: name, collections: collections.slice(i, i + NAMES_PER_LINE).join(' ') }, '[database-room] names');
      }
    }
  } catch (err) {
    logger.warn({ err: err?.message }, '[database-room] check failed');
  }
}

module.exports = { readDatabaseRoom, reportDatabaseRoom };
