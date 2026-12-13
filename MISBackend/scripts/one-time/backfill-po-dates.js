/*
 * One-time: set poDate on purchase orders that have none, from the date
 * written in their notes. Formerly POST /api/purchaseorder/backfill-dates.
 *
 *   node scripts/one-time/backfill-po-dates.js           # report
 *   node scripts/one-time/backfill-po-dates.js --apply   # write
 */
const { run } = require('./_run');
const PurchaseOrder = require('../../src/repositories/purchaseOrder');
const { parseDateFromNotes } = require('../../src/utils/poNotesDate');

run('backfill-po-dates', async ({ apply }) => {
  const pos = await PurchaseOrder.find({ poDate: null }).lean();
  const fixable = pos
    .map((po) => ({ po, poDate: parseDateFromNotes(po.notes || '') }))
    .filter((row) => row.poDate);
  if (apply) {
    for (const { po, poDate } of fixable) {
      await PurchaseOrder.collection.updateOne({ _id: po._id }, { $set: { poDate, createdAt: poDate } });
    }
  }
  return {
    withoutDate: pos.length,
    datableFromNotes: fixable.length,
    updated: apply ? fixable.length : 0,
    alreadyComplete: fixable.length === 0,
    sample: fixable.slice(0, 20).map(({ po, poDate }) => ({ PO_Number: po.PO_Number, poDate })),
  };
});
