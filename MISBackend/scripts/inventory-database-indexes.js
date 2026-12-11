'use strict';

// Read-only: lists live indexes and collection sizes for the collections the
// website integration depends on. Prints no document contents.
// Usage: MONGO_URI=<read-only connection> node scripts/inventory-database-indexes.js

require('dotenv').config();
const mongoose = require('mongoose');

const { inventoryDatabaseIndexes } = require('../src/services/databaseIndexInventory');

async function run() {
  if (!process.env.MONGO_URI) throw new Error('Set MONGO_URI to a read-only database connection.');
  // autoIndex/autoCreate off: this script must never create or sync indexes.
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false, readPreference: 'secondaryPreferred' });
  console.log(JSON.stringify(await inventoryDatabaseIndexes(mongoose.connection.db), null, 2));
}

run().catch((error) => {
  console.error('Database index inventory failed:', error.name, error.codeName || error.code || '');
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
