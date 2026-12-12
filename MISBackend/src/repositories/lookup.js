const mongoose = require('mongoose');

/**
 * One collection for the small name lists that used to be a collection each:
 * customer groups, user groups, task groups, priorities and payment modes.
 * Production sits at the MongoDB provider's collection cap, and each of these
 * held a handful of {uuid, name} rows.
 *
 * Each list keeps its own model (Customergroup, Usergroup, …) as a Mongoose
 * discriminator, with its original field names, so existing routes and
 * services read and write exactly as before. `lookupType` says which list a
 * row belongs to; every query through a list's model is filtered by it.
 *
 * Data is moved by scripts/migrate-collection-consolidation.js (dry run by
 * default).
 */
const LookupSchema = new mongoose.Schema({}, {
  collection: 'lookups',
  discriminatorKey: 'lookupType',
});
LookupSchema.index({ lookupType: 1 });

const Lookup = mongoose.models.Lookup || mongoose.model('Lookup', LookupSchema);

function defineLookup(modelName, lookupType, schema) {
  if (mongoose.models[modelName]) return mongoose.models[modelName];
  return Lookup.discriminator(modelName, schema, lookupType);
}

module.exports = { Lookup, defineLookup };
