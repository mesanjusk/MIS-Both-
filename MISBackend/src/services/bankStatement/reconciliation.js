// Finds the bank ledger behind a statement and matches or posts its rows in the unified ledger.
const BankStatement = require('../../repositories/bankStatement');
const DiaryDraft = require('../../repositories/diaryDraft');
const Transaction = require('../../repositories/transaction');
const Customer = require('../../repositories/customer');
const logger = require('../../utils/logger');
const { resolve: resolveAccount } = require('../accountRegistry');
const {
  SYSTEM_ACCOUNTS,
  BUSINESS_SOURCES,
  upsertBalancedTransaction,
  reverseAndDeleteTransaction,
} = require('../accountingPostingService');
const { suggestBankEntriesForUpload, attachBankSuggestions } = require('../bankEntryAiService');

// Auto-match bank statement entries against diary bank entries
async function autoMatchEntries(stmtEntries) {
  if (!stmtEntries.length) return stmtEntries;

  // Load all diary pages that have bank entries
  const diaries = await DiaryDraft.find(
    { 'entries.book': 'bank' },
    { diary_uuid: 1, diary_date: 1, entries: 1 }
  ).lean();

  for (const stmtEntry of stmtEntries) {
    const stmtAmt = stmtEntry.credit > 0 ? stmtEntry.credit : stmtEntry.debit;
    if (!stmtAmt) continue;

    let bestScore = 0;
    let bestDiaryUuid = null;
    let bestEntryUuid = null;
    let bestParty = '';
    let ambiguous = false;

    for (const diary of diaries) {
      const bankEntries = (diary.entries || []).filter(
        (e) => e.book === 'bank' && e.entry_status !== 'rejected'
      );

      for (const dEntry of bankEntries) {
        // Amount must match exactly
        if (dEntry.amount !== stmtAmt) continue;

        // Direction must match (diary 'in' ↔ statement credit; diary 'out' ↔ statement debit)
        if (dEntry.direction !== stmtEntry.direction) continue;

        // Local matching window: at most two calendar days.
        const daysDiff = Math.abs(
          (new Date(stmtEntry.txn_date) - new Date(diary.diary_date)) / 86400000
        );
        if (daysDiff > 2) continue;

        let score = 50; // amount exact match
        if (daysDiff === 0) score += 30;
        else if (daysDiff === 1) score += 20;
        else if (daysDiff <= 3) score += 10;
        else score += 3;

        // Party name appears in description (word-level match)
        const descLower = stmtEntry.description.toLowerCase();
        const partyWords = dEntry.party.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
        if (partyWords.some((w) => descLower.includes(w))) score += 20;

        if (score === bestScore && bestScore > 0 && String(bestEntryUuid) !== String(dEntry.entry_uuid)) ambiguous = true;
        if (score > bestScore) {
          ambiguous = false;
          bestScore = score;
          bestDiaryUuid = diary.diary_uuid;
          bestEntryUuid = dEntry.entry_uuid;
          bestParty = dEntry.party;
        }
      }
    }

    if (bestScore >= 70 && !ambiguous) {
      stmtEntry.match_status             = 'matched';
      stmtEntry.match_score              = bestScore;
      stmtEntry.matched_diary_uuid       = bestDiaryUuid;
      stmtEntry.matched_diary_entry_uuid = bestEntryUuid;
      stmtEntry.matched_party            = bestParty;
    }
  }

  return stmtEntries;
}

async function addUploadAiSuggestions(entries) {
  try {
    const result = await suggestBankEntriesForUpload(entries);
    attachBankSuggestions(entries, result.suggestions);
    return result;
  } catch (err) {
    logger.warn({ err }, 'Local bank-entry suggestions skipped; continuing statement upload');
    return { ai: { provider: 'local', status: 'temporarily_unavailable' }, suggestions: [], remainingCount: entries.length };
  }
}

async function persistBankAiSuggestion(statementUuid, entry, suggestion) {
  const plainEntry = typeof entry?.toObject === 'function' ? entry.toObject() : { ...entry };
  const staged = attachBankSuggestions([plainEntry], [suggestion])[0];
  const entryUuid = String(entry.entry_uuid);
  const pendingFilter = { 'e.entry_uuid': entryUuid, 'e.entry_status': { $nin: ['confirmed', 'rejected'] } };
  const saved = await BankStatement.updateOne(
    { statement_uuid: statementUuid, entries: { $elemMatch: { entry_uuid: entryUuid, entry_status: { $nin: ['confirmed', 'rejected'] } } } },
    { $set: { 'entries.$[e].ai_suggestion': suggestion } },
    { arrayFilters: [pendingFilter] }
  );
  if (!saved.modifiedCount) return false;

  if (staged.auto_suggested && !plainEntry.account_assigned) {
    await BankStatement.updateOne(
      { statement_uuid: statementUuid },
      { $set: {
        'entries.$[e].account_assigned': staged.account_assigned,
        'entries.$[e].account_assigned_uuid': staged.account_assigned_uuid,
        'entries.$[e].account_assigned_name': staged.account_assigned_name,
        'entries.$[e].account_assigned_type': staged.account_assigned_type,
        'entries.$[e].auto_suggested': true,
        'entries.$[e].suggestion_source': staged.suggestion_source,
      } },
      { arrayFilters: [{ ...pendingFilter, 'e.account_assigned': { $in: ['', null] } }] }
    );
  }
  return true;
}

// --------------- bank-ledger reconciliation helpers ---------------

const normalizeLedgerName = (value) => String(value || '')
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const BANK_NAME_NOISE = new Set([
  'upi', 'bank', 'account', 'acct', 'a/c', 'current', 'saving', 'savings',
  'sbi', 'state', 'india', 'branch', 'business', 'digital'
]);

const meaningfulBankTokens = (value) => normalizeLedgerName(value)
  .split(' ')
  .filter((token) => token && token.length > 1 && !BANK_NAME_NOISE.has(token));

function scoreBankLedgerName(statementAccountName, ledgerName) {
  const target = normalizeLedgerName(statementAccountName);
  const candidate = normalizeLedgerName(ledgerName);
  if (!target || !candidate) return 0;
  if (target === candidate) return 100;
  if (target.includes(candidate) || candidate.includes(target)) return 90;

  const targetTokens = meaningfulBankTokens(target);
  const candidateTokens = meaningfulBankTokens(candidate);
  if (!targetTokens.length || !candidateTokens.length) return 0;

  const candidateSet = new Set(candidateTokens);
  const overlap = targetTokens.filter((token) => candidateSet.has(token)).length;
  if (!overlap) return 0;

  const targetCoverage = overlap / targetTokens.length;
  const candidateCoverage = overlap / candidateTokens.length;

  // Full coverage of the shorter real name is a strong signal. This handles
  // statement names like "SANJU SK" vs ledger names like "UPI Sanju Sk".
  if (targetCoverage === 1 || candidateCoverage === 1) return 80 + overlap;
  if (overlap >= 2 && targetCoverage >= 0.6 && candidateCoverage >= 0.6) return 70 + overlap;
  return overlap * 10;
}

function chooseBankLedgerDoc(statementAccountName, docs = [], { allowFallback = true } = {}) {
  const bankDocs = (docs || []).filter(
    (doc) => doc?.Customer_uuid && doc?.Customer_name && !/cash/i.test(doc.Customer_name)
  );
  if (!bankDocs.length) return null;

  const ranked = bankDocs
    .map((doc) => ({ doc, score: scoreBankLedgerName(statementAccountName, doc.Customer_name) }))
    .sort((a, b) => b.score - a.score);

  if (ranked[0]?.score >= 70) return ranked[0].doc;
  return allowFallback ? bankDocs[0] : null;
}

async function inferStatementBankLedgerFromLinkedTransactions(stmt, docs = []) {
  const bankById = new Map();
  const bankByName = new Map();
  for (const doc of docs || []) {
    if (!doc?.Customer_uuid || !doc?.Customer_name || /cash/i.test(doc.Customer_name)) continue;
    bankById.set(String(doc.Customer_uuid), doc);
    bankByName.set(normalizeLedgerName(doc.Customer_name), doc);
  }
  if (!bankById.size) return null;

  const linkedEntries = (stmt?.entries || []).filter((entry) => entry?.transaction_uuid);
  if (!linkedEntries.length) return null;

  const txnIds = [...new Set(linkedEntries.map((entry) => entry.transaction_uuid).filter(Boolean))];
  const transactions = await Transaction.find({
    Transaction_uuid: { $in: txnIds },
  }).lean();
  const txnMap = new Map(transactions.map((txn) => [String(txn.Transaction_uuid), txn]));
  const counts = new Map();

  for (const entry of linkedEntries) {
    const txn = txnMap.get(String(entry.transaction_uuid));
    if (!txn) continue;

    const source = String(txn.Source || '');
    if (source === BUSINESS_SOURCES.BANK_STATEMENT ||
        source.startsWith(`${BUSINESS_SOURCES.BANK_STATEMENT}:`)) {
      continue;
    }

    const amount = roundMoney(entry.credit > 0 ? entry.credit : entry.debit);
    if (!(amount > 0)) continue;

    const expectedType = entry.direction === 'in' ? 'Debit' : 'Credit';
    for (const line of txn.Journal_entry || []) {
      if (String(line?.Type || '') !== expectedType || roundMoney(line?.Amount) !== amount) continue;
      const doc = bankById.get(String(line?.Account_id || '')) ||
        bankByName.get(normalizeLedgerName(line?.Account_name));
      if (!doc) continue;
      const key = String(doc.Customer_uuid);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }

  if (!counts.size) return null;
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) return null;
  return bankById.get(ranked[0][0]) || null;
}

async function resolveStatementBankLedger(stmt) {
  const docs = await Customer.find(
    { Customer_group: 'Bank and Account' },
    { Customer_name: 1, Customer_uuid: 1 }
  ).lean();

  // Explicit user selection is authoritative.
  if (stmt?.ledger_account_locked && stmt?.ledger_account_uuid) {
    const locked = docs.find(
      (doc) => String(doc.Customer_uuid) === String(stmt.ledger_account_uuid)
    );
    if (locked) {
      stmt.ledger_account_name = locked.Customer_name;
      return { uuid: locked.Customer_uuid, name: locked.Customer_name };
    }
  }

  // Existing confirmed Diary/manual links are the strongest automatic signal:
  // inspect their bank-side journal leg and use the bank ledger that already
  // appears there. This works even when the imported statement header is
  // generic (for example "SBI Bank Account").
  const inferredFromLinks = await inferStatementBankLedgerFromLinkedTransactions(stmt, docs);
  if (inferredFromLinks) {
    stmt.ledger_account_uuid = inferredFromLinks.Customer_uuid;
    stmt.ledger_account_name = inferredFromLinks.Customer_name;
    return { uuid: inferredFromLinks.Customer_uuid, name: inferredFromLinks.Customer_name };
  }

  // Otherwise retry confident name matching. This repairs statements that were
  // previously persisted to the first bank ledger merely because the parser
  // account name did not exactly equal the MIS ledger name.
  const confident = chooseBankLedgerDoc(stmt?.account_name, docs, { allowFallback: false });
  if (confident) {
    stmt.ledger_account_uuid = confident.Customer_uuid;
    stmt.ledger_account_name = confident.Customer_name;
    return { uuid: confident.Customer_uuid, name: confident.Customer_name };
  }

  // If an earlier auto mapping exists and still resolves, keep it rather than
  // switching accounts again without evidence.
  if (stmt?.ledger_account_uuid) {
    const existing = docs.find(
      (doc) => String(doc.Customer_uuid) === String(stmt.ledger_account_uuid)
    );
    if (existing) {
      stmt.ledger_account_name = existing.Customer_name;
      return { uuid: existing.Customer_uuid, name: existing.Customer_name };
    }
  }

  const chosen = chooseBankLedgerDoc(stmt?.account_name, docs, { allowFallback: true });
  if (chosen) {
    stmt.ledger_account_uuid = chosen.Customer_uuid;
    stmt.ledger_account_name = chosen.Customer_name;
    return { uuid: chosen.Customer_uuid, name: chosen.Customer_name };
  }

  // Safe fallback for installations that have not configured a dedicated bank
  // ledger customer yet.
  const fallback = await resolveAccount(SYSTEM_ACCOUNTS.BANK);
  stmt.ledger_account_uuid = fallback.uuid;
  stmt.ledger_account_name = fallback.name;
  return fallback;
}

async function resolveStatementBankLedgerEvidence(stmt) {
  const docs = await Customer.find(
    { Customer_group: 'Bank and Account' },
    { Customer_name: 1, Customer_uuid: 1 }
  ).lean();

  if (stmt?.ledger_account_locked && stmt?.ledger_account_uuid) {
    const locked = docs.find((doc) => String(doc.Customer_uuid) === String(stmt.ledger_account_uuid));
    if (locked) return { uuid: locked.Customer_uuid, name: locked.Customer_name };
  }

  const inferred = await inferStatementBankLedgerFromLinkedTransactions(stmt, docs);
  if (inferred) return { uuid: inferred.Customer_uuid, name: inferred.Customer_name };

  const confident = chooseBankLedgerDoc(stmt?.account_name, docs, { allowFallback: false });
  if (confident) return { uuid: confident.Customer_uuid, name: confident.Customer_name };

  const inferredFromPending = await inferStatementBankLedgerFromPendingEntries(stmt, docs);
  if (inferredFromPending) return inferredFromPending;

  if (stmt?.ledger_account_uuid) {
    const existing = docs.find((doc) => String(doc.Customer_uuid) === String(stmt.ledger_account_uuid));
    if (existing) return { uuid: existing.Customer_uuid, name: existing.Customer_name };
  }

  return null;
}

const roundMoney = (value) => Number(Number(value || 0).toFixed(2));

const escapeRegexLiteral = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function chooseCustomerCounterparty(value, customers = []) {
  const raw = String(value || '').trim();
  if (!raw) return { customer: null, ambiguous: false };

  const lower = raw.toLowerCase();
  const matches = (customers || []).filter(
    (customer) =>
      customer?.Customer_uuid &&
      String(customer?.Customer_name || '').trim().toLowerCase() === lower
  );

  if (matches.length === 1) {
    return { customer: matches[0], ambiguous: false };
  }

  const exactCase = matches.filter(
    (customer) => String(customer?.Customer_name || '').trim() === raw
  );
  if (exactCase.length === 1) {
    return { customer: exactCase[0], ambiguous: false };
  }

  return { customer: null, ambiguous: matches.length > 1 };
}

async function resolveAssignedCounterparty(value) {
  const raw = String(value || '').trim();
  if (!raw) {
    throw Object.assign(new Error('Assigned account is required'), { statusCode: 400 });
  }

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    return resolveAccount(raw);
  }

  const customers = await Customer.find(
    { Customer_name: { $regex: new RegExp('^' + escapeRegexLiteral(raw) + '$', 'i') } },
    { Customer_uuid: 1, Customer_name: 1 }
  ).limit(5).lean();

  const picked = chooseCustomerCounterparty(raw, customers);
  if (picked.customer) {
    return {
      uuid: picked.customer.Customer_uuid,
      name: picked.customer.Customer_name,
    };
  }
  if (picked.ambiguous) {
    throw Object.assign(
      new Error("More than one customer named '" + raw + "' exists. Select a unique customer before posting."),
      { statusCode: 409 }
    );
  }

  return resolveAccount(raw);
}

function lineMatchesAccount(line, identifiers = []) {
  const candidates = identifiers
    .filter(Boolean)
    .map((value) => String(value).trim().toLowerCase());
  const id = String(line?.Account_id || '').trim().toLowerCase();
  const name = String(line?.Account_name || '').trim().toLowerCase();
  return candidates.includes(id) || candidates.includes(name);
}

function transactionJournalMatchesBankEntry(transaction, entry, bankLedger, assignedAcct) {
  if (!transaction || !entry || !bankLedger || !assignedAcct) return false;

  const amount = roundMoney(entry.credit > 0 ? entry.credit : entry.debit);
  if (!(amount > 0)) return false;

  const bankType = entry.direction === 'in' ? 'Debit' : 'Credit';
  const counterType = entry.direction === 'in' ? 'Credit' : 'Debit';
  const bankIds = [bankLedger.uuid, bankLedger.name];
  const counterIds = [assignedAcct.uuid, assignedAcct.name, entry.account_assigned];

  const lines = Array.isArray(transaction.Journal_entry) ? transaction.Journal_entry : [];
  const bankLeg = lines.some((line) =>
    lineMatchesAccount(line, bankIds) &&
    String(line?.Type || '') === bankType &&
    roundMoney(line?.Amount) === amount
  );
  const counterLeg = lines.some((line) =>
    lineMatchesAccount(line, counterIds) &&
    String(line?.Type || '') === counterType &&
    roundMoney(line?.Amount) === amount
  );

  return bankLeg && counterLeg;
}

function transactionMatchesBankEntry(transaction, entry, bankLedger, assignedAcct) {
  if (!transactionJournalMatchesBankEntry(transaction, entry, bankLedger, assignedAcct)) {
    return false;
  }

  const source = String(transaction.Source || '');
  if (source === BUSINESS_SOURCES.BANK_STATEMENT ||
      source.startsWith(`${BUSINESS_SOURCES.BANK_STATEMENT}:`)) {
    return false;
  }

  return true;
}

function utcDayDistance(leftValue, rightValue) {
  const left = new Date(leftValue);
  const right = new Date(rightValue);
  if (Number.isNaN(left.getTime()) || Number.isNaN(right.getTime())) return null;
  const leftDay = Date.UTC(left.getUTCFullYear(), left.getUTCMonth(), left.getUTCDate());
  const rightDay = Date.UTC(right.getUTCFullYear(), right.getUTCMonth(), right.getUTCDate());
  return Math.round(Math.abs(leftDay - rightDay) / 86400000);
}

function counterpartyLineForBankEntry(transaction, entry, bankLedger) {
  const amount = roundMoney(entry?.credit > 0 ? entry.credit : entry?.debit);
  if (!(amount > 0)) return { line: null, ambiguous: false };

  const bankType = entry.direction === 'in' ? 'Debit' : 'Credit';
  const counterType = entry.direction === 'in' ? 'Credit' : 'Debit';
  const bankIds = [bankLedger?.uuid, bankLedger?.name];
  const counterIds = [entry.account_assigned].filter(Boolean);
  const lines = Array.isArray(transaction?.Journal_entry) ? transaction.Journal_entry : [];
  const hasBankLeg = lines.some((line) =>
    lineMatchesAccount(line, bankIds) &&
    String(line?.Type || '') === bankType &&
    roundMoney(line?.Amount) === amount
  );
  if (!hasBankLeg) return { line: null, ambiguous: false };

  const counterparties = lines.filter((line) =>
    !lineMatchesAccount(line, bankIds) &&
    String(line?.Type || '') === counterType &&
    roundMoney(line?.Amount) === amount &&
    (!counterIds.length || lineMatchesAccount(line, counterIds)) &&
    (line?.Account_id || line?.Account_name)
  );

  const unique = new Map();
  counterparties.forEach((line) => {
    const key = String(line.Account_id || line.Account_name).trim().toLowerCase();
    if (!unique.has(key)) unique.set(key, line);
  });
  if (unique.size !== 1) return { line: null, ambiguous: unique.size > 1 };
  return { line: [...unique.values()][0], ambiguous: false };
}

function partyDescriptionScore(description, partyName) {
  const ignoredTokens = new Set([
    'from', 'to', 'upi', 'neft', 'rtgs', 'imps', 'payment', 'transfer', 'txn', 'transaction',
    'ref', 'reference', 'credit', 'debit', 'bank', 'account', 'online', 'paid', 'received',
  ]);
  const meaningfulTokens = (value) => normalizeLedgerName(value)
    .split(' ')
    .filter((token) => token.length > 2 && !ignoredTokens.has(token));
  const descriptionTokens = meaningfulTokens(description);
  const partyTokens = meaningfulTokens(partyName);
  if (!descriptionTokens.length || !partyTokens.length) return 0;
  const descriptionSet = new Set(descriptionTokens);
  return partyTokens.some((token) => descriptionSet.has(token)) ? 20 : 0;
}

function selectClosestLedgerMatch(candidates, referenceNo = '') {
  if (!candidates.length) return { transaction: null, ambiguous: false, matches: [] };

  if (referenceNo) {
    const normalizedRef = String(referenceNo).replace(/\s+/g, '').toLowerCase();
    const referenceMatches = candidates.filter((candidate) =>
      String(candidate.transaction?.Upi_reference || '').replace(/\s+/g, '').toLowerCase() === normalizedRef
    );
    if (referenceMatches.length === 1) {
      return { ...referenceMatches[0], ambiguous: false, matches: referenceMatches };
    }
    if (referenceMatches.length > 1) candidates = referenceMatches;
  }

  const descriptionScore = Math.max(...candidates.map((candidate) => candidate.descriptionScore || 0));
  if (descriptionScore > 0) {
    candidates = candidates.filter((candidate) => (candidate.descriptionScore || 0) === descriptionScore);
  }

  const closestDays = Math.min(...candidates.map((candidate) => candidate.daysDiff));
  const closest = candidates.filter((candidate) => candidate.daysDiff === closestDays);
  if (closest.length !== 1) return { transaction: null, ambiguous: true, matches: closest };
  return { ...closest[0], ambiguous: false, matches: closest };
}

async function findExistingLedgerTransaction({ entry, bankLedger, assignedAcct, excludeTransactionUuid }) {
  const txnDate = entry?.txn_date ? new Date(entry.txn_date) : null;
  if (!txnDate || Number.isNaN(txnDate.getTime())) {
    return { transaction: null, ambiguous: false, matches: [] };
  }

  const dayStart = new Date(txnDate);
  dayStart.setUTCHours(0, 0, 0, 0);
  const rangeStart = new Date(dayStart);
  rangeStart.setUTCDate(rangeStart.getUTCDate() - 2);
  const rangeEnd = new Date(dayStart);
  rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 3);

  const dayTransactions = await Transaction.find({
    Transaction_date: { $gte: rangeStart, $lt: rangeEnd },
  }).sort({ Transaction_id: 1 }).lean();

  const matches = dayTransactions
    .filter((txn) =>
      String(txn.Transaction_uuid || '') !== String(excludeTransactionUuid || '') &&
      transactionMatchesBankEntry(txn, entry, bankLedger, assignedAcct)
    )
    .map((transaction) => ({
      transaction,
      daysDiff: utcDayDistance(entry.txn_date, transaction.Transaction_date),
      descriptionScore: partyDescriptionScore(
        entry.description,
        counterpartyLineForBankEntry(transaction, entry, assignedAcct)?.line?.Account_name
      ),
    }))
    .filter((candidate) => candidate.daysDiff !== null && candidate.daysDiff <= 2);

  const selected = selectClosestLedgerMatch(matches, entry.ref_no);

  return {
    transaction: selected.transaction,
    ambiguous: selected.ambiguous,
    matches: selected.matches.map((candidate) => candidate.transaction),
  };
}

async function autoLinkExistingLedgerTransactions(stmt, bankLedger) {
  const pendingEntries = (stmt?.entries || []).filter(
    (entry) => entry.entry_status !== 'rejected' && !entry.transaction_uuid && entry.txn_date
  );
  if (!pendingEntries.length || !bankLedger?.uuid) {
    return { linkedEntryUuids: [], linked: 0, ambiguous: 0 };
  }

  const validDates = pendingEntries
    .map((entry) => new Date(entry.txn_date))
    .filter((date) => !Number.isNaN(date.getTime()));
  if (!validDates.length) return { linkedEntryUuids: [], linked: 0, ambiguous: 0 };

  const firstDate = new Date(Math.min(...validDates.map((date) => date.getTime())));
  const lastDate = new Date(Math.max(...validDates.map((date) => date.getTime())));
  firstDate.setUTCHours(0, 0, 0, 0);
  firstDate.setUTCDate(firstDate.getUTCDate() - 2);
  lastDate.setUTCHours(0, 0, 0, 0);
  lastDate.setUTCDate(lastDate.getUTCDate() + 3);

  const transactions = await Transaction.find({
    Transaction_date: { $gte: firstDate, $lt: lastDate },
  }).sort({ Transaction_id: 1 }).lean();

  const usedTransactionUuids = new Set(
    (stmt.entries || [])
      .filter((entry) => entry.entry_status === 'confirmed' && entry.transaction_uuid)
      .map((entry) => String(entry.transaction_uuid))
  );
  const linkedEntryUuids = [];
  let ambiguous = 0;

  for (const entry of pendingEntries) {
    const candidates = [];
    for (const transaction of transactions) {
      const transactionUuid = String(transaction.Transaction_uuid || '');
      const source = String(transaction.Source || '');
      if (!transactionUuid || usedTransactionUuids.has(transactionUuid)) continue;
      if (source === BUSINESS_SOURCES.BANK_STATEMENT || source.startsWith(`${BUSINESS_SOURCES.BANK_STATEMENT}:`)) continue;

      const daysDiff = utcDayDistance(entry.txn_date, transaction.Transaction_date);
      if (daysDiff === null || daysDiff > 2) continue;

      const counterparty = counterpartyLineForBankEntry(transaction, entry, bankLedger);
      if (counterparty.ambiguous) continue;
      if (!counterparty.line) continue;
      candidates.push({
        transaction,
        counterpartyLine: counterparty.line,
        daysDiff,
        descriptionScore: partyDescriptionScore(entry.description, counterparty.line.Account_name),
      });
    }

    const selected = selectClosestLedgerMatch(candidates, entry.ref_no);
    if (selected.ambiguous) {
      ambiguous += 1;
      continue;
    }
    if (!selected.transaction) continue;

    const linkedTransaction = selected.transaction;
    const partyLine = selected.counterpartyLine;
    const party = String(partyLine.Account_name || partyLine.Account_id || '').trim();
    if (!party) continue;

    entry.account_assigned = party;
    entry.transaction_uuid = linkedTransaction.Transaction_uuid;
    entry.entry_status = 'confirmed';
    entry.match_status = 'manual';
    entry.matched_party = party;
    const diaryLink = diaryLinkFromSource(linkedTransaction.Source);
    if (diaryLink) {
      entry.matched_diary_uuid = diaryLink.diaryUuid;
      entry.matched_diary_entry_uuid = diaryLink.entryUuid;
    }

    usedTransactionUuids.add(String(linkedTransaction.Transaction_uuid));
    linkedEntryUuids.push(entry.entry_uuid);
  }

  return { linkedEntryUuids, linked: linkedEntryUuids.length, ambiguous };
}

async function inferStatementBankLedgerFromPendingEntries(stmt, docs = []) {
  const bankDocs = (docs || []).filter(
    (doc) => doc?.Customer_uuid && doc?.Customer_name && !/cash/i.test(doc.Customer_name)
  );
  const candidates = (stmt?.entries || []).filter(
    (entry) => entry.entry_status !== 'rejected' && !entry.transaction_uuid && entry.txn_date
  );
  if (!bankDocs.length || !candidates.length) return null;

  const dates = candidates.map((entry) => new Date(entry.txn_date)).filter((date) => !Number.isNaN(date.getTime()));
  if (!dates.length) return null;
  const rangeStart = new Date(Math.min(...dates.map((date) => date.getTime())));
  const rangeEnd = new Date(Math.max(...dates.map((date) => date.getTime())));
  rangeStart.setUTCHours(0, 0, 0, 0);
  rangeStart.setUTCDate(rangeStart.getUTCDate() - 2);
  rangeEnd.setUTCHours(0, 0, 0, 0);
  rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 3);

  const transactions = await Transaction.find({
    Transaction_date: { $gte: rangeStart, $lt: rangeEnd },
  }).lean();
  const ledgerCandidates = new Map();

  for (const entry of candidates) {
    for (const transaction of transactions) {
      const source = String(transaction.Source || '');
      if (source === BUSINESS_SOURCES.BANK_STATEMENT || source.startsWith(`${BUSINESS_SOURCES.BANK_STATEMENT}:`)) continue;
      const daysDiff = utcDayDistance(entry.txn_date, transaction.Transaction_date);
      if (daysDiff === null || daysDiff > 2) continue;

      for (const doc of bankDocs) {
        const counterparty = counterpartyLineForBankEntry(transaction, entry, {
          uuid: doc.Customer_uuid,
          name: doc.Customer_name,
        });
        if (!counterparty.line) continue;
        const score = partyDescriptionScore(entry.description, counterparty.line.Account_name);
        const current = ledgerCandidates.get(String(doc.Customer_uuid)) || { doc, score: 0, count: 0 };
        current.score += score;
        current.count += 1;
        ledgerCandidates.set(String(doc.Customer_uuid), current);
      }
    }
  }

  if (!ledgerCandidates.size) return null;
  const ranked = [...ledgerCandidates.values()].sort((a, b) => b.score - a.score || b.count - a.count);
  if (ranked.length === 1) {
    return { uuid: ranked[0].doc.Customer_uuid, name: ranked[0].doc.Customer_name };
  }

  const named = ranked
    .map((candidate) => ({
      ...candidate,
      nameScore: scoreBankLedgerName(stmt?.account_name, candidate.doc.Customer_name),
    }))
    .sort((a, b) => b.nameScore - a.nameScore);
  if (named[0].nameScore >= 70 && named[0].nameScore > named[1].nameScore) {
    return { uuid: named[0].doc.Customer_uuid, name: named[0].doc.Customer_name };
  }

  // If the statement name is generic, a unique counterparty-name signal from
  // the narration can still identify the bank ledger like Day Book suggestions.
  if (ranked[0].score > 0 && ranked[0].score > ranked[1].score) {
    return { uuid: ranked[0].doc.Customer_uuid, name: ranked[0].doc.Customer_name };
  }
  return null;
}

function diaryLinkFromSource(source) {
  const match = String(source || '').match(/^diary:([^:]+):([^:]+)$/);
  return match ? { diaryUuid: match[1], entryUuid: match[2] } : null;
}

async function ensureBankEntryInLedger({ stmt, entry, actor }) {
  if (!entry?.account_assigned) {
    return { mode: 'skipped', reason: 'missing_account' };
  }

  const amount = roundMoney(entry.credit > 0 ? entry.credit : entry.debit);
  if (!(amount > 0)) {
    return { mode: 'skipped', reason: 'invalid_amount' };
  }

  const [bankLedger, assignedAcct] = await Promise.all([
    resolveStatementBankLedger(stmt),
    resolveAssignedCounterparty(entry.account_assigned),
  ]);

  if (assignedAcct.name === assignedAcct.uuid) {
    throw Object.assign(
      new Error(`Assigned account '${entry.account_assigned}' could not be resolved. Check Accounts/Customers.`),
      { statusCode: 400 }
    );
  }

  const currentTxn = entry.transaction_uuid
    ? await Transaction.findOne({ Transaction_uuid: entry.transaction_uuid }).lean()
    : null;
  const currentSource = String(currentTxn?.Source || '');
  const currentIsBankOwned =
    currentSource === BUSINESS_SOURCES.BANK_STATEMENT ||
    currentSource.startsWith(`${BUSINESS_SOURCES.BANK_STATEMENT}:`);

  // A stored transaction_uuid is only authoritative when its journal actually
  // matches this bank row: same bank ledger, counter-account, direction and amount.
  // Older repair code trusted any non-bank-owned transaction_uuid and could mark
  // a row "confirmed" even when that transaction belonged to another ledger.
  if (currentTxn && transactionJournalMatchesBankEntry(currentTxn, entry, bankLedger, assignedAcct)) {
    entry.entry_status = 'confirmed';
    if (entry.match_status === 'unmatched') entry.match_status = 'manual';
    entry.matched_party = entry.account_assigned || entry.matched_party;
    return {
      mode: currentIsBankOwned ? 'verified' : 'linked',
      transaction: currentTxn,
      existing: true,
    };
  }

  // Before creating or moving a bank-statement-owned posting, look for the
  // same amount + direction + counter-account on the actual bank ledger within
  // two calendar days. Bank and diary dates can differ by a day or two.
  const candidate = await findExistingLedgerTransaction({
    entry,
    bankLedger,
    assignedAcct,
    excludeTransactionUuid: currentTxn?.Transaction_uuid,
  });

  if (candidate.transaction) {
    if (currentTxn && currentIsBankOwned) {
      await reverseAndDeleteTransaction({ Transaction_uuid: currentTxn.Transaction_uuid });
    }

    entry.entry_status = 'confirmed';
    entry.transaction_uuid = candidate.transaction.Transaction_uuid;
    entry.match_status = 'manual';
    entry.matched_party = entry.account_assigned || entry.matched_party;

    const diaryLink = diaryLinkFromSource(candidate.transaction.Source);
    if (diaryLink) {
      entry.matched_diary_uuid = diaryLink.diaryUuid;
      entry.matched_diary_entry_uuid = diaryLink.entryUuid;
    }

    return { mode: 'linked', transaction: candidate.transaction, existing: true };
  }

  if (candidate.ambiguous) {
    return {
      mode: 'ambiguous',
      matches: candidate.matches.map((txn) => ({
        Transaction_uuid: txn.Transaction_uuid,
        Transaction_id: txn.Transaction_id,
      })),
    };
  }

  const source = `${BUSINESS_SOURCES.BANK_STATEMENT}:${stmt.statement_uuid}:${entry.entry_uuid}`;
  const common = {
    amount,
    paymentMode: 'Bank',
    description: entry.description || entry.account_assigned,
    transactionDate: entry.txn_date || new Date(),
    createdBy: actor || 'bank_statement',
    source,
    reference: entry.ref_no || '',
  };

  const posting = entry.direction === 'in'
    ? await upsertBalancedTransaction({
        ...common,
        debitAccount: bankLedger.uuid,
        creditAccount: assignedAcct.uuid,
      })
    : await upsertBalancedTransaction({
        ...common,
        debitAccount: assignedAcct.uuid,
        creditAccount: bankLedger.uuid,
      });

  entry.entry_status = 'confirmed';
  entry.transaction_uuid = posting.transaction.Transaction_uuid;
  if (entry.match_status === 'unmatched') entry.match_status = 'manual';
  entry.matched_party = entry.account_assigned || entry.matched_party;
  return { mode: currentTxn ? 'reposted' : 'created', transaction: posting.transaction, existing: posting.existing };
}

async function repairConfirmedBankStatementsWithEvidence() {
  const statements = await BankStatement.find({
    'entries.entry_status': 'confirmed',
  });

  const summary = {
    statementsScanned: statements.length,
    statementsRepaired: 0,
    verified: 0,
    linked: 0,
    created: 0,
    reposted: 0,
    ambiguous: 0,
    skipped: 0,
  };

  const docs = await Customer.find(
    { Customer_group: 'Bank and Account' },
    { Customer_name: 1, Customer_uuid: 1 }
  ).lean();

  for (const stmt of statements) {
    let evidence = null;
    if (stmt.ledger_account_locked && stmt.ledger_account_uuid) {
      evidence = docs.find(
        (doc) => String(doc.Customer_uuid) === String(stmt.ledger_account_uuid)
      ) || null;
    }
    if (!evidence) {
      evidence = await inferStatementBankLedgerFromLinkedTransactions(stmt, docs);
    }
    if (!evidence) {
      evidence = chooseBankLedgerDoc(stmt.account_name, docs, { allowFallback: false });
    }

    // Never mutate a statement at startup without positive account evidence.
    if (!evidence) continue;

    stmt.ledger_account_uuid = evidence.Customer_uuid;
    stmt.ledger_account_name = evidence.Customer_name;

    let changed = false;
    for (const entry of stmt.entries || []) {
      if (entry.entry_status !== 'confirmed') continue;
      const result = await ensureBankEntryInLedger({
        stmt,
        entry,
        actor: 'bank_statement_startup_repair',
      });
      if (Object.prototype.hasOwnProperty.call(summary, result.mode)) {
        summary[result.mode] += 1;
      }
      if (result.mode === 'linked' || result.mode === 'created' || result.mode === 'reposted') {
        changed = true;
      }
    }

    if (changed || stmt.isModified()) {
      await stmt.save();
      summary.statementsRepaired += 1;
    }
  }

  return summary;
}

module.exports = {
  normalizeLedgerName,
  autoLinkExistingLedgerTransactions,
  ensureBankEntryInLedger,
  persistBankAiSuggestion,
  resolveStatementBankLedger,
  roundMoney,
  resolveAssignedCounterparty,
  autoMatchEntries,
  resolveStatementBankLedgerEvidence,
  chooseCustomerCounterparty,
  chooseBankLedgerDoc,
  scoreBankLedgerName,
  inferStatementBankLedgerFromLinkedTransactions,
  repairConfirmedBankStatementsWithEvidence,
  transactionJournalMatchesBankEntry,
  transactionMatchesBankEntry,
  utcDayDistance,
  counterpartyLineForBankEntry,
  selectClosestLedgerMatch,
  findExistingLedgerTransaction,
  inferStatementBankLedgerFromPendingEntries,
  addUploadAiSuggestions,
};
