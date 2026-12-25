/**
 * Replace a ledger's opening balance: back out every existing posting and write
 * the new one as a single unit, so a failure can never leave the ledger with its
 * old opening balance removed and nothing in its place.
 */
const Transaction = require('../repositories/transaction');
const { updateBalancesForJournal, reverseBalancesForJournal } = require('./accountRegistry');
const { atomically } = require('../utils/atomically');

/**
 * @param {object}      options
 * @param {object[]}    options.existing     lean postings to remove
 * @param {object|null} [options.replacement] the new posting, or null to only remove
 * @returns {Promise<object|null>} the new posting
 */
async function replaceOpeningBalance({ existing, replacement = null }) {
  return atomically(async () => {
    for (const txn of existing) {
      const { deletedCount } = await Transaction.deleteOne({ _id: txn._id });
      if (deletedCount !== 0) await reverseBalancesForJournal(txn.Journal_entry || []);
    }
    if (!replacement) return null;

    const created = await Transaction.create(replacement);
    await updateBalancesForJournal(replacement.Journal_entry);
    return created;
  });
}

module.exports = { replaceOpeningBalance };
