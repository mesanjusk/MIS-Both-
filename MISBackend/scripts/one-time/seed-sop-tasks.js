/*
 * One-time setup: load the default SOP tasks. Does nothing when SOP tasks
 * already exist. Formerly POST /api/sop/seed.
 *
 *   node scripts/one-time/seed-sop-tasks.js           # report
 *   node scripts/one-time/seed-sop-tasks.js --apply   # write
 *
 * (Default operations settings are still loaded from the Responsibilities and
 * Operations Settings screens via POST /api/operations/seed, which is additive.)
 */
const { run } = require('./_run');
const { seedDefaultTasks, SOPTask } = require('../../src/services/sopService');

run('seed-sop-tasks', async ({ apply }) => {
  const existing = await SOPTask.countDocuments();
  if (!apply) return { existingSopTasks: existing, wouldSeed: existing === 0 };
  return { existingSopTasks: existing, ...(await seedDefaultTasks()) };
});
