/*
 * One-time: move journal lines off the duplicate "Opening Balance" account
 * onto the correct one, then remove the duplicate account.
 * Formerly GET /api/accounts/fix-opening-balance-uuid.
 *
 *   node scripts/one-time/fix-opening-balance-uuid.js           # report
 *   node scripts/one-time/fix-opening-balance-uuid.js --apply   # write
 *
 * The report shows whether it is already complete: 0 transactions on the old
 * account and the old account absent.
 */
const { run } = require('./_run');
const Accounts = require('../../src/repositories/accounts');
const Transaction = require('../../src/repositories/transaction');

const OLD_UUID = '45d3945d-949b-436d-b7f9-e11dac1a8eb7';
const NEW_UUID = '4cbfbba5-a50e-46fe-bd90-5877ea73e665';

run('fix-opening-balance-uuid', async ({ apply }) => {
  const target = await Accounts.findOne({ Account_uuid: NEW_UUID }).lean();
  const oldAccount = await Accounts.findOne({ Account_uuid: OLD_UUID }).lean();
  const txns = await Transaction.find({ 'Journal_entry.Account_id': OLD_UUID }).lean();
  const status = {
    targetAccountFound: Boolean(target),
    oldAccountStillExists: Boolean(oldAccount),
    transactionsOnOldAccount: txns.length,
    alreadyComplete: !oldAccount && txns.length === 0,
  };
  if (!apply || status.alreadyComplete) return status;
  if (!target) throw new Error('Correct Opening Balance account not found; nothing changed.');

  let migrated = 0;
  for (const txn of txns) {
    const lines = (txn.Journal_entry || []).map((line) => (line.Account_id === OLD_UUID
      ? { ...line, Account_id: target.Account_uuid, Account_name: target.Account_name }
      : line));
    await Transaction.updateOne({ _id: txn._id }, { $set: { Journal_entry: lines } });
    migrated += 1;
  }
  // Only remove the duplicate once nothing points at it any more.
  const left = await Transaction.countDocuments({ 'Journal_entry.Account_id': OLD_UUID });
  const deleted = left === 0 ? (await Accounts.deleteOne({ Account_uuid: OLD_UUID })).deletedCount : 0;
  return { ...status, migratedTransactions: migrated, duplicateAccountRemoved: deleted === 1 };
});
