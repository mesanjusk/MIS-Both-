// Checks applied to a statement as it is imported: overlaps with confirmed rows, direction, summary.
const { v4: uuid } = require('uuid');
const BankStatement = require('../../repositories/bankStatement');
const Transaction = require('../../repositories/transaction');
const {
  normalizeLedgerName,
  roundMoney,
  utcDayDistance,
  autoMatchEntries,
  addUploadAiSuggestions,
  resolveStatementBankLedgerEvidence,
  autoLinkExistingLedgerTransactions,
} = require('./reconciliation');

// --------------- routes ---------------


/**
 * Import overlap protection: reuse an already confirmed movement from a prior
 * statement instead of posting it a second time. Amount alone is NOT unique:
 * require the same bank, direction, date within two days, and independent
 * reference or description+running-balance evidence.
 */
function sameImportedBank(a, b) {
  const aId = String(a.ledger_account_uuid || '').trim();
  const bId = String(b.ledger_account_uuid || '').trim();
  if (aId && bId) return aId === bId;
  const aName = normalizeLedgerName(a.ledger_account_name || a.account_name);
  const bName = normalizeLedgerName(b.ledger_account_name || b.account_name);
  return Boolean(aName && bName && aName === bName);
}

function sameStatementMovement(a, b) {
  const amountA = roundMoney(a.credit > 0 ? a.credit : a.debit);
  const amountB = roundMoney(b.credit > 0 ? b.credit : b.debit);
  if (!(amountA > 0) || amountA !== amountB || a.direction !== b.direction) return false;
  const diff = utcDayDistance(a.txn_date, b.txn_date);
  if (diff === null || diff > 2) return false;
  const refA = String(a.ref_no || '').trim().toUpperCase();
  const refB = String(b.ref_no || '').trim().toUpperCase();
  if (refA && refB) return refA === refB;
  const descriptionA = String(a.description || '').replace(/\s+/g, ' ').trim().toUpperCase();
  const descriptionB = String(b.description || '').replace(/\s+/g, ' ').trim().toUpperCase();
  return Boolean(descriptionA && descriptionA.length >= 8 &&
    descriptionA === descriptionB &&
    Number(a.balance) === Number(b.balance));
}

async function findPreviouslyConfirmedStatementMovement(stmt, entry) {
  if (!entry?.txn_date) return { match: null, ambiguous: false };
  const start = new Date(entry.txn_date);
  const end = new Date(entry.txn_date);
  if (Number.isNaN(start.getTime())) return { match: null, ambiguous: false };
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - 2);
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() + 3);
  const candidates = await BankStatement.find({
    statement_uuid: { $ne: stmt.statement_uuid },
    'entries.txn_date': { $gte: start, $lt: end },
    'entries.entry_status': 'confirmed',
  }).lean();
  const matches = [];
  for (const other of candidates) {
    if (!sameImportedBank(stmt, other)) continue;
    for (const prior of other.entries || []) {
      if (prior.entry_status !== 'confirmed' || !prior.transaction_uuid) continue;
      if (sameStatementMovement(entry, prior)) matches.push(prior);
    }
  }
  const uniqueIds = [...new Set(matches.map((candidate) => String(candidate.transaction_uuid)))];
  if (uniqueIds.length !== 1) return { match: null, ambiguous: uniqueIds.length > 1 };
  const transaction = await Transaction.findOne({ Transaction_uuid: uniqueIds[0] }).lean();
  return { match: transaction ? { transaction, previous: matches[0] } : null, ambiguous: false };
}

async function reuseOverlappingConfirmedEntries(statement) {
  let reused = 0;
  let ambiguous = 0;
  for (const entry of statement.entries || []) {
    const previous = await findPreviouslyConfirmedStatementMovement(statement, entry);
    if (previous.ambiguous) { ambiguous += 1; continue; }
    if (!previous.match) continue;
    entry.transaction_uuid = previous.match.transaction.Transaction_uuid;
    entry.entry_status = 'confirmed';
    entry.match_status = 'manual';
    entry.account_assigned = previous.match.previous.account_assigned || '';
    entry.matched_party = previous.match.previous.matched_party || entry.account_assigned;
    reused += 1;
  }
  return { reused, ambiguous };
}

// Pre-reconcile every uploaded statement regardless of its date range.
// Import all bank rows for audit, but expose only genuine unmatched rows as
// pending work; never create ledger postings as part of upload.
function summarizeImportedBankEntries(entries) {
  const rows = entries || [];
  return {
    total: rows.length,
    already_entered: rows.filter((e) =>
      (e.entry_status === 'confirmed' && Boolean(e.transaction_uuid)) ||
      (e.match_status === 'matched' || e.match_status === 'manual')
    ).length,
    pending: rows.filter((e) => e.entry_status === 'pending' && e.match_status === 'unmatched').length,
    confirmed: rows.filter((e) => e.entry_status === 'confirmed' && Boolean(e.transaction_uuid)).length,
  };
}

async function prepareUploadedBankStatement({ entries, accountName, uploaded_by }) {
  const enriched = await autoMatchEntries(entries);
  const dates = enriched.map((e) => e.txn_date).sort((a, b) => a - b);
  const statement = new BankStatement({
    statement_uuid: uuid(),
    account_name: accountName || 'Bank Account',
    uploaded_by,
    period_start: dates[0],
    period_end: dates[dates.length - 1],
    entries: enriched,
  });
  const overlap = await reuseOverlappingConfirmedEntries(statement);

  const bankLedger = await resolveStatementBankLedgerEvidence(statement);
  const ledgerMatch = bankLedger
    ? await autoLinkExistingLedgerTransactions(statement, bankLedger)
    : { linked: 0, ambiguous: 0 };
  if (bankLedger) {
    statement.ledger_account_uuid = bankLedger.uuid;
    statement.ledger_account_name = bankLedger.name;
  }

  // A single Day Book row must not hide multiple imported bank movements.
  const usedDiaryEntries = new Set();
  for (const entry of statement.entries || []) {
    if (!entry.matched_diary_entry_uuid || entry.match_status !== 'matched') continue;
    const diaryEntryUuid = String(entry.matched_diary_entry_uuid);
    if (usedDiaryEntries.has(diaryEntryUuid) && entry.entry_status !== 'confirmed') {
      entry.match_status = 'unmatched';
      entry.match_score = 0;
      entry.matched_diary_uuid = null;
      entry.matched_diary_entry_uuid = null;
      entry.matched_party = '';
    } else {
      usedDiaryEntries.add(diaryEntryUuid);
    }
  }

  // Local suggestions concern only rows that still need a user action.
  const outstanding = (statement.entries || []).filter((entry) =>
    entry.entry_status === 'pending' && entry.match_status === 'unmatched'
  );
  const aiReview = await addUploadAiSuggestions(outstanding);
  await statement.save();

  return { statement, overlap, ledgerMatch, aiReview,
    summary: summarizeImportedBankEntries(statement.entries) };
}

// POST /api/bank-statement/:uuid/sync-ledger
// Idempotently repairs already-confirmed rows created before bank statements
// were mapped to the real bank ledger. Existing Diary/manual transactions are
// linked instead of duplicated; rows with no existing match are moved/created
// in the configured bank ledger.
// Safely repair historical SBI imports affected by the old two-amount parser.
// Only pending, unposted entries are mutable; confirmed ledger movements are
// reported for manual review rather than silently rewriting accounting history.
function repairImportedBankDirection(entry) {
  const desc = String(entry.description || '').trim().toUpperCase();
  const debitEvidence = /^(TO |BY DEBIT|DEBIT)/.test(desc) || /\/UPI\/DR\//.test(desc);
  const creditEvidence = (/^(BY |INB |CREDIT|NEFT CR|IMPS CR)/.test(desc) || /\/UPI\/CR\//.test(desc)) && !debitEvidence;
  if (debitEvidence === creditEvidence) return null;
  const actualDirection = debitEvidence ? 'out' : 'in';
  const amount = Number(entry.debit || entry.credit || 0);
  if (!(amount > 0)) return null;
  const mismatch = actualDirection !== entry.direction ||
    (debitEvidence ? Number(entry.credit || 0) > 0 : Number(entry.debit || 0) > 0);
  if (!mismatch) return null;
  const refMatch = desc.match(/(?:UPI\/(?:CR|DR)\/|NEFT\*[^*]+\*)([A-Z0-9]{8,})/i);
  return { direction: actualDirection, debit: debitEvidence ? amount : 0,
    credit: debitEvidence ? 0 : amount, ref_no: entry.ref_no || refMatch?.[1] || '' };
}

module.exports = {
  prepareUploadedBankStatement,
  findPreviouslyConfirmedStatementMovement,
  repairImportedBankDirection,
  summarizeImportedBankEntries,
  sameStatementMovement,
  sameImportedBank,
};
