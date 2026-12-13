/*
 * Shared runner for the one-time maintenance scripts in this folder.
 *
 * Every script here used to be an HTTP endpoint (Dec 2026 core cleanup moved
 * them out of the API so nothing can trigger them by accident). Each one:
 *   - is report-only by default and writes nothing,
 *   - writes only when run with --apply,
 *   - never runs at startup or during deployment.
 * Take and verify a database backup (scripts/backup-mongo.sh) before --apply.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');

async function run(name, fn) {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGO_URI is not set.');
    process.exit(1);
  }
  console.log(`${name} — ${APPLY ? 'APPLY (writes changes)' : 'dry run (no changes)'}`);
  await mongoose.connect(uri);
  try {
    const result = await fn({ apply: APPLY });
    console.log(JSON.stringify(result, null, 2));
    if (!APPLY) console.log('\nNothing was changed. Re-run with --apply to write these changes.');
  } finally {
    await mongoose.disconnect();
  }
}

module.exports = { run, APPLY };
