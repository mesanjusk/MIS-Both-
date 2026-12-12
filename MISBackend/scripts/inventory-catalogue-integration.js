'use strict';

// Read-only phase 0 inventory for the SanjuSK website integration.
// Prints counts and sizes only (no names, numbers, prices or balances).
// Usage: MONGO_URI=<read-only connection> node scripts/inventory-catalogue-integration.js

require('dotenv').config();
const mongoose = require('mongoose');

const { inventoryCatalogueIntegration } = require('../src/services/catalogueIntegrationInventory');

async function run() {
  if (!process.env.MONGO_URI) throw new Error('Set MONGO_URI to a read-only database connection.');
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false, readPreference: 'secondaryPreferred' });
  console.log(JSON.stringify(await inventoryCatalogueIntegration(mongoose.connection.db), null, 2));
}

run().catch((error) => {
  console.error('Catalogue integration inventory failed:', error.name, error.codeName || error.code || '');
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
