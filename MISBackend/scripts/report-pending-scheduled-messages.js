/*
 * Read-only: lists general scheduled WhatsApp messages that were still waiting
 * when MIS stopped sending them (Dec 2026 core cleanup moved general message
 * scheduling to MetaBSP).
 *
 *   node scripts/report-pending-scheduled-messages.js
 *
 * Prints counts and every row with status 'scheduled' or 'sending', so they
 * can be re-created in MetaBSP. Writes nothing.
 */
require('dotenv').config();
const mongoose = require('mongoose');

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);
  const col = mongoose.connection.db.collection('scheduledmessages');
  const byStatus = await col.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]).toArray();
  console.log('scheduledmessages by status:', byStatus);
  const pending = await col.find({ status: { $in: ['scheduled', 'sending'] } }).sort({ sendAt: 1 }).toArray();
  console.log(`\n${pending.length} pending message(s):`);
  for (const row of pending) {
    console.log(`${row.sendAt?.toISOString?.() || row.sendAt}  to=${row.to}  status=${row.status}  ${String(row.message || '').slice(0, 80)}`);
  }
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err.message);
  try { await mongoose.disconnect(); } catch { /* closed */ }
  process.exit(1);
});
