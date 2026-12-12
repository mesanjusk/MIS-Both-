/**
 * Shared allocator for human-facing running numbers (Transaction_id,
 * Attendance_Record_ID, …). transactionNumberService and
 * attendanceNumberService used to carry identical copies of this code.
 *
 * Numbers come from an atomic $inc on a Counter document, so concurrent
 * callers always receive distinct values. Before the first allocation in a
 * process the counter is lifted ($max) above the highest number already
 * stored, because rows written by older max+1 code can sit above the counter.
 */
const Counter = require('../repositories/counter');

function createSequenceAllocator({ counterId, model, field }) {
  let seedPromise = null;

  function ensureSeeded() {
    if (!seedPromise) {
      seedPromise = (async () => {
        const highest = await model.findOne()
          .sort({ [field]: -1 })
          .select(field)
          .lean();

        const max = Number(highest?.[field] || 0);
        if (max > 0) {
          await Counter.updateOne(
            { _id: counterId },
            { $max: { seq: max } },
            { upsert: true }
          );
        }
      })().catch((err) => {
        // Let the next caller retry rather than caching a failed seed.
        seedPromise = null;
        throw err;
      });
    }
    return seedPromise;
  }

  async function allocate() {
    await ensureSeeded();
    const counter = await Counter.findByIdAndUpdate(
      counterId,
      { $inc: { seq: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    ).lean();
    return Number(counter?.seq || 1);
  }

  /** Test seam — drops the memoized seed so a fresh run re-reads the collection. */
  function _resetSeedCache() {
    seedPromise = null;
  }

  return { allocate, ensureSeeded, COUNTER_ID: counterId, _resetSeedCache };
}

module.exports = { createSequenceAllocator };
