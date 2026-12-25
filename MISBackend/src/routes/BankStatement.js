const express = require('express');
const { requireAuth } = require('../middleware/auth');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const BankStatement = require('../repositories/bankStatement');
const DiaryDraft = require('../repositories/diaryDraft');
const Transaction = require('../repositories/transaction');
const Customer = require('../repositories/customer');
const logger = require('../utils/logger');
const { BUSINESS_SOURCES, upsertBalancedTransaction, reverseAndDeleteTransaction } = require('../services/accountingPostingService');
const { suggestBankEntryMatches } = require('../services/bankEntryAiService');
const {
  parseSbiPdfText,
  parseSbiTextFormat,
  parseSbiCsv,
  toAmt,
  parseDateStr,
  normHeader,
} = require('../services/bankStatement/statementParsers');
const {
  prepareUploadedBankStatement,
  findPreviouslyConfirmedStatementMovement,
  repairImportedBankDirection,
  summarizeImportedBankEntries,
  sameStatementMovement,
  sameImportedBank,
} = require('../services/bankStatement/importReview');
const {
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
} = require('../services/bankStatement/reconciliation');

const router = express.Router();

router.use(requireAuth);

// Multer: memory storage, PDF only, max 10 MB
const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf') cb(null, true);
    else cb(new Error('Only PDF files are accepted'));
  },
});

// POST /api/bank-statement/upload-pdf
router.post('/upload-pdf', pdfUpload.single('pdf'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'PDF file is required (field name: pdf)' });
    }
    const uploaded_by = req.body.uploaded_by || req.query.uploaded_by || 'user';

    let pdfData;
    try {
      pdfData = await pdfParse(req.file.buffer);
    } catch (parseErr) {
      logger.error({ parseErr }, 'pdf-parse failed');
      return res.status(422).json({ success: false, message: 'Could not read PDF. Make sure it is not password-protected.' });
    }

    let parsed = parseSbiPdfText(pdfData.text);
    // Fallback to fixed-width text format (works when PDF text looks like notepad export)
    if (parsed.error || !parsed.entries.length) {
      const fallback = parseSbiTextFormat(pdfData.text);
      if (!fallback.error) parsed = fallback;
    }
    const { entries, error, accountName } = parsed;
    if (error) {
      return res.status(400).json({
        success: false,
        message: error,
        debug_text_preview: pdfData.text.substring(0, 3000),
      });
    }

    const { statement, overlap, ledgerMatch, aiReview, summary } =
      await prepareUploadedBankStatement({ entries, accountName: accountName || 'SBI Bank Account', uploaded_by });

    return res.status(201).json({
      success: true,
      message: 'PDF bank statement uploaded',
      result: statement,
      overlap,
      ledger_match: ledgerMatch,
      summary,
      ai_review: { status: aiReview.ai?.status || 'unavailable', suggested: aiReview.suggestions.length, remaining: aiReview.remainingCount },
    });
  } catch (err) {
    logger.error({ err }, 'POST /bank-statement/upload-pdf');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/bank-statement/upload-csv
router.post('/upload-csv', async (req, res) => {
  try {
    const { csv_text, uploaded_by } = req.body;
    if (!csv_text || !uploaded_by) {
      return res.status(400).json({ success: false, message: 'csv_text and uploaded_by are required' });
    }

    let parsed = parseSbiCsv(csv_text);
    // Fallback to fixed-width text/notepad format
    if (parsed.error || !parsed.entries.length) {
      parsed = parseSbiTextFormat(csv_text);
    }
    const { entries, error, accountName } = parsed;
    if (error) return res.status(400).json({ success: false, message: error });
    if (!entries.length) return res.status(400).json({ success: false, message: 'No valid entries found' });

    const { statement, overlap, ledgerMatch, aiReview, summary } =
      await prepareUploadedBankStatement({ entries, accountName, uploaded_by });

    return res.status(201).json({
      success: true,
      message: 'Bank statement uploaded',
      result: statement,
      overlap,
      ledger_match: ledgerMatch,
      summary,
      ai_review: { status: aiReview.ai?.status || 'unavailable', suggested: aiReview.suggestions.length, remaining: aiReview.remainingCount },
    });
  } catch (err) {
    logger.error({ err }, 'POST /bank-statement/upload-csv');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Reconciliation coverage is computed from confirmed rows, not upload order.
// An older statement upload must never move the reconciled-through date backward.
router.get('/reconciliation-status', async (_req, res) => {
  try {
    const statements = await BankStatement.find({}, {
      account_name: 1, ledger_account_uuid: 1, ledger_account_name: 1,
      period_end: 1, entries: 1,
    }).lean();
    const byBank = new Map();
    for (const statement of statements) {
      const key = String(statement.ledger_account_uuid ||
        normalizeLedgerName(statement.ledger_account_name || statement.account_name)).trim();
      if (!key) continue;
      const status = byBank.get(key) || {
        bank: statement.ledger_account_name || statement.account_name,
        latest_statement_date: null,
        last_confirmed_date: null,
        confirmed_entries: 0,
      };
      if (statement.period_end && (!status.latest_statement_date ||
        new Date(statement.period_end) > new Date(status.latest_statement_date))) {
        status.latest_statement_date = statement.period_end;
      }
      for (const entry of statement.entries || []) {
        if (entry.entry_status !== 'confirmed' || !entry.transaction_uuid || !entry.txn_date) continue;
        status.confirmed_entries += 1;
        if (!status.last_confirmed_date || new Date(entry.txn_date) > new Date(status.last_confirmed_date)) {
          status.last_confirmed_date = entry.txn_date;
        }
      }
      byBank.set(key, status);
    }
    return res.json({ success: true, result: [...byBank.values()] });
  } catch (err) {
    logger.error({ err }, 'GET /bank-statement/reconciliation-status');
    return res.status(500).json({ success: false, message: 'Could not retrieve reconciliation status' });
  }
});

// GET /api/bank-statement  — list all, newest first
router.get('/', async (req, res) => {
  try {
    const list = await BankStatement.find({}, { entries: 0 }).sort({ createdAt: -1 }).lean();
    return res.json({ success: true, result: list });
  } catch (err) {
    logger.error({ err }, 'GET /bank-statement');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/bank-statement/ledger-accounts
// Bank/customer ledgers that can represent an imported statement.
router.get('/ledger-accounts', async (_req, res) => {
  try {
    const docs = await Customer.find(
      { Customer_group: 'Bank and Account' },
      { Customer_name: 1, Customer_uuid: 1 }
    ).sort({ Customer_name: 1 }).lean();

    const result = docs
      .filter((doc) => doc?.Customer_uuid && doc?.Customer_name && !/cash/i.test(doc.Customer_name))
      .map((doc) => ({ uuid: doc.Customer_uuid, name: doc.Customer_name }));

    return res.json({ success: true, result });
  } catch (err) {
    logger.error({ err }, 'GET /bank-statement/ledger-accounts');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PUT /api/bank-statement/:uuid/ledger-account
// Explicitly choose the bank ledger for a statement and immediately repair all
// confirmed rows so the visible ledger reflects reconciliation.
router.put('/:uuid/ledger-account', async (req, res) => {
  try {
    const { ledger_account_uuid } = req.body || {};
    if (!ledger_account_uuid) {
      return res.status(400).json({ success: false, message: 'ledger_account_uuid is required' });
    }

    const bankDoc = await Customer.findOne({
      Customer_uuid: ledger_account_uuid,
      Customer_group: 'Bank and Account',
    }, { Customer_name: 1, Customer_uuid: 1 }).lean();

    if (!bankDoc || !bankDoc.Customer_name || /cash/i.test(bankDoc.Customer_name)) {
      return res.status(400).json({ success: false, message: 'Select a valid non-cash Bank and Account ledger' });
    }

    const stmt = await BankStatement.findOne({ statement_uuid: req.params.uuid }).lean();
    if (!stmt) return res.status(404).json({ success: false, message: 'Statement not found' });

    stmt.ledger_account_uuid = bankDoc.Customer_uuid;
    stmt.ledger_account_name = bankDoc.Customer_name;
    stmt.ledger_account_locked = true;

    const stats = { verified: 0, linked: 0, created: 0, reposted: 0, ambiguous: 0, skipped: 0 };
    const autoLinked = await autoLinkExistingLedgerTransactions(stmt, {
      uuid: bankDoc.Customer_uuid,
      name: bankDoc.Customer_name,
    });
    stats.linked += autoLinked.linked;
    stats.ambiguous += autoLinked.ambiguous;
    const autoLinkedEntryUuids = new Set(autoLinked.linkedEntryUuids);

    for (const entry of stmt.entries || []) {
      if (entry.entry_status !== 'confirmed') continue;
      if (autoLinkedEntryUuids.has(entry.entry_uuid)) continue;

      const result = await ensureBankEntryInLedger({
        stmt,
        entry,
        actor: req.user?.userName || 'bank_statement_mapping',
      });

      if (Object.prototype.hasOwnProperty.call(stats, result.mode)) stats[result.mode] += 1;
      else stats.skipped += 1;
    }

    await stmt.save();
    return res.json({
      success: true,
      message: `Bank ledger set to ${bankDoc.Customer_name} and confirmed rows synchronized`,
      result: stmt,
      sync: stats,
    });
  } catch (err) {
    logger.error({ err }, 'PUT /bank-statement/:uuid/ledger-account');
    return res.status(err?.statusCode || 500).json({ success: false, message: err.message || 'Internal server error' });
  }
});

// GET /api/bank-statement/by-date?date=YYYY-MM-DD
// Returns unmatched, non-confirmed bank statement entries for a given date
router.get('/by-date', async (req, res) => {
  try {
    const { date } = req.query;
    if (!date) return res.status(400).json({ success: false, message: 'date query param required (YYYY-MM-DD)' });

    const dayStart = new Date(`${date}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        Number.isNaN(dayStart.valueOf()) || dayStart.toISOString().slice(0, 10) !== date) {
      return res.status(400).json({ success: false, message: 'Invalid date (expected YYYY-MM-DD)' });
    }
    const dayEnd = new Date(dayStart);
    dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

    const eligible = {
      'entries.txn_date': { $gte: dayStart, $lt: dayEnd },
      // Older imports can omit these fields. Keep those rows visible for review.
      'entries.entry_status': { $nin: ['confirmed', 'rejected'] },
      'entries.match_status': { $nin: ['matched', 'manual'] },
    };
    const entries = await BankStatement.aggregate([
      { $match: { 'entries.txn_date': eligible['entries.txn_date'] } },
      { $unwind: '$entries' },
      { $match: eligible },
      { $replaceWith: { $mergeObjects: [
        '$entries', { statement_uuid: '$statement_uuid', account_name: '$account_name' },
      ] } },
    ]);

    return res.json({ success: true, result: entries });
  } catch (err) {
    logger.error({ err }, 'GET /bank-statement/by-date');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

async function countPendingEntriesWithoutAi() {
  const [row] = await BankStatement.aggregate([
    { $unwind: '$entries' },
    { $match: {
      'entries.entry_status': { $nin: ['confirmed', 'rejected'] },
      'entries.ai_suggestion': null,
    } },
    { $count: 'count' },
  ]);
  return Number(row?.count || 0);
}

// Backfill existing statements in bounded, restartable batches. Repeated calls
// skip entries that already have a suggestion and never post to the ledger.
router.post('/ai-review-existing', async (req, res) => {
  try {
    if (req.body?.allow_external_ai !== true) return res.status(403).json({ success: false, message: 'Explicit Gemini data-sharing consent is required for this review.' });
    const requestedLimit = Number(req.body?.limit || 25);
    const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(25, Math.floor(requestedLimit))) : 25;
    const statements = await BankStatement.find({
      'entries.entry_status': { $nin: ['confirmed', 'rejected'] },
    }, { statement_uuid: 1, createdAt: 1, entries: 1 }).sort({ createdAt: 1 }).lean();
    const selected = [];
    for (const statement of statements) {
      for (const entry of statement.entries || []) {
        if (entry.entry_status === 'confirmed' || entry.entry_status === 'rejected' || entry.ai_suggestion) continue;
        selected.push({ statementUuid: statement.statement_uuid, entry });
        if (selected.length >= limit) break;
      }
      if (selected.length >= limit) break;
    }

    if (!selected.length) {
      return res.json({ success: true, reviewed: 0, remainingCount: 0, ai: { provider: 'gemini', status: 'ready' } });
    }

    const excludedDiaryEntryUuids = [
      ...selected.map(({ entry }) => entry.matched_diary_entry_uuid).filter(Boolean).map(String),
    ];
    const suggestions = [];
    let status = 'ready';
    for (let start = 0; start < selected.length; start += 25) {
      const result = await suggestBankEntryMatches({
        entries: selected.slice(start, start + 25).map(({ entry }) => entry),
        excludedDiaryEntryUuids,
      });
      if (result.ai?.status === 'not_configured' || result.ai?.status === 'temporarily_unavailable') {
        status = result.ai.status;
        break;
      }
      if (result.ai?.status === 'empty_response') status = 'empty_response';
      suggestions.push(...(result.suggestions || []));
      for (const suggestion of result.suggestions || []) {
        if (suggestion.suggestedDiary?.diaryEntryUuid) excludedDiaryEntryUuids.push(suggestion.suggestedDiary.diaryEntryUuid);
      }
    }

    if (status === 'not_configured') {
      return res.status(503).json({ success: false, message: 'Gemini is not configured on the MIS backend.' });
    }
    if (!suggestions.length && status === 'temporarily_unavailable') {
      return res.status(503).json({ success: false, message: 'Gemini could not review historical bank entries. Try again later.' });
    }

    const selectedByUuid = new Map(selected.map((item) => [String(item.entry.entry_uuid), item]));
    let reviewed = 0;
    for (const suggestion of suggestions) {
      const match = selectedByUuid.get(String(suggestion.entryUuid));
      if (!match) continue;
      if (await persistBankAiSuggestion(match.statementUuid, match.entry, suggestion)) reviewed += 1;
    }

    const remainingCount = await countPendingEntriesWithoutAi();
    return res.json({
      success: true,
      reviewed,
      remainingCount,
      ai: { provider: 'gemini', status },
    });
  } catch (err) {
    logger.error({ err }, 'POST /bank-statement/ai-review-existing');
    return res.status(500).json({ success: false, message: 'Could not review existing bank entries with AI.' });
  }
});

// Read-only Gemini suggestions for a bounded batch of pending statement rows.
// The UI applies any accepted recommendation separately, so AI never posts to
// the ledger or changes reconciliation state on its own.
router.post('/:uuid/ai-suggestions', async (req, res) => {
  try {
    if (req.body?.allow_external_ai !== true) return res.status(403).json({ success: false, message: 'Explicit Gemini data-sharing consent is required for this review.' });
    const entryUuids = Array.isArray(req.body?.entry_uuids) ? [...new Set(req.body.entry_uuids.map(String))] : [];
    if (!entryUuids.length || entryUuids.length > 25) {
      return res.status(400).json({ success: false, message: 'Supply between 1 and 25 bank entry IDs per AI review batch.' });
    }

    const stmt = await BankStatement.findOne({ statement_uuid: req.params.uuid });
    if (!stmt) return res.status(404).json({ success: false, message: 'Statement not found' });

    const selected = new Map((stmt.entries || []).map((entry) => [String(entry.entry_uuid), entry]));
    const entries = entryUuids.map((entryUuid) => selected.get(entryUuid));
    if (entries.some((entry) => !entry)) {
      return res.status(400).json({ success: false, message: 'One or more entries do not belong to this bank statement.' });
    }
    if (entries.some((entry) => entry.entry_status === 'confirmed' || entry.entry_status === 'rejected')) {
      return res.status(400).json({ success: false, message: 'AI review is available only for pending bank entries.' });
    }

    const excludedDiaryEntryUuids = Array.isArray(req.body?.excluded_diary_entry_uuids)
      ? req.body.excluded_diary_entry_uuids.slice(-200).map(String)
      : [];
    const result = await suggestBankEntryMatches({ entries, excludedDiaryEntryUuids });
    if (result.ai?.status === 'not_configured') {
      return res.status(503).json({ success: false, message: 'Gemini is not configured on the MIS backend.', ai: result.ai });
    }
    if (result.ai?.status === 'temporarily_unavailable') {
      return res.status(503).json({ success: false, message: 'Gemini could not review these bank entries. Try again later.', ai: result.ai });
    }
    for (const suggestion of result.suggestions) {
      const entry = selected.get(String(suggestion.entryUuid));
      if (entry) await persistBankAiSuggestion(stmt.statement_uuid, entry, suggestion);
    }
    return res.json({ success: true, ...result });
  } catch (err) {
    logger.error({ err }, 'POST /bank-statement/:uuid/ai-suggestions');
    return res.status(500).json({ success: false, message: 'Could not review bank entries with AI.' });
  }
});

// GET /api/bank-statement/:uuid
router.get('/:uuid', async (req, res) => {
  try {
    const stmt = await BankStatement.findOne({ statement_uuid: req.params.uuid }).lean();
    if (!stmt) return res.status(404).json({ success: false, message: 'Statement not found' });
    return res.json({ success: true, result: stmt });
  } catch (err) {
    logger.error({ err }, 'GET /bank-statement/:uuid');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PUT /api/bank-statement/:uuid/entry/:entryUuid  — update match or account assignment
router.put('/:uuid/entry/:entryUuid', async (req, res) => {
  try {
    const stmt = await BankStatement.findOne({ statement_uuid: req.params.uuid });
    if (!stmt) return res.status(404).json({ success: false, message: 'Statement not found' });

    const entry = (stmt.entries || []).find((e) => e.entry_uuid === req.params.entryUuid);
    if (!entry) return res.status(404).json({ success: false, message: 'Entry not found' });

    const {
      match_status, matched_diary_uuid, matched_diary_entry_uuid, matched_party,
      account_assigned, entry_status,
    } = req.body;

    if (match_status === 'matched') {
      if (!matched_diary_uuid || !matched_diary_entry_uuid) {
        return res.status(400).json({ success: false, message: 'A Diary entry is required for a matched status.' });
      }
      const diary = await DiaryDraft.findOne({ diary_uuid: matched_diary_uuid }, {
        diary_uuid: 1, diary_date: 1, entries: 1,
      }).lean();
      const diaryEntry = (diary?.entries || []).find((candidate) => candidate.entry_uuid === matched_diary_entry_uuid);
      const bankAmount = roundMoney(entry.credit > 0 ? entry.credit : entry.debit);
      const diaryDays = diary?.diary_date && entry.txn_date
        ? Math.abs((new Date(entry.txn_date) - new Date(diary.diary_date)) / 86400000)
        : Infinity;
      if (!diaryEntry || diaryEntry.book !== 'bank' || diaryEntry.entry_status === 'rejected' ||
          diaryEntry.direction !== entry.direction || roundMoney(diaryEntry.amount) !== bankAmount || diaryDays > 7) {
        return res.status(400).json({ success: false, message: 'The selected Diary entry does not match this bank transaction.' });
      }
      const alreadyUsedInStatement = (stmt.entries || []).some((candidate) =>
        candidate.entry_uuid !== entry.entry_uuid &&
        candidate.entry_status !== 'rejected' &&
        String(candidate.matched_diary_entry_uuid || '') === String(matched_diary_entry_uuid)
      );
      const alreadyUsedElsewhere = await BankStatement.findOne({
        statement_uuid: { $ne: stmt.statement_uuid },
        entries: { $elemMatch: {
          matched_diary_entry_uuid: String(matched_diary_entry_uuid),
          entry_status: { $ne: 'rejected' },
        } },
      }, { statement_uuid: 1 }).lean();
      if (alreadyUsedInStatement || alreadyUsedElsewhere) {
        return res.status(409).json({ success: false, message: 'This Diary entry is already linked to another bank entry.' });
      }
    }

    if (entry_status === 'confirmed' && entry.entry_status !== 'confirmed') {
      return res.status(400).json({
        success: false,
        message: 'Use the confirm action so a ledger transaction is created before marking this row confirmed',
      });
    }

    const setFields = {};
    if (match_status             !== undefined) setFields['entries.$[e].match_status']             = match_status;
    if (matched_diary_uuid       !== undefined) setFields['entries.$[e].matched_diary_uuid']       = matched_diary_uuid;
    if (matched_diary_entry_uuid !== undefined) setFields['entries.$[e].matched_diary_entry_uuid'] = matched_diary_entry_uuid;
    if (matched_party            !== undefined) setFields['entries.$[e].matched_party']            = matched_party;
    if (account_assigned         !== undefined) {
      setFields['entries.$[e].account_assigned'] = account_assigned;
      setFields['entries.$[e].auto_suggested'] = false;
      setFields['entries.$[e].suggestion_source'] = '';
    }
    if (entry_status             !== undefined) setFields['entries.$[e].entry_status']             = entry_status;
    if (match_status === 'manual') setFields['entries.$[e].match_status'] = 'manual';

    if (entry.entry_status === 'confirmed' && entry.transaction_uuid) {
      const linkedTxn = await Transaction.findOne({ Transaction_uuid: entry.transaction_uuid });
      const linkedSource = String(linkedTxn?.Source || '');
      const isBankOwned =
        linkedSource === BUSINESS_SOURCES.BANK_STATEMENT ||
        linkedSource.startsWith(`${BUSINESS_SOURCES.BANK_STATEMENT}:`);

      if (entry_status !== undefined && entry_status !== 'confirmed') {
        if (isBankOwned) {
          await reverseAndDeleteTransaction({ Transaction_uuid: entry.transaction_uuid });
        }
        setFields['entries.$[e].transaction_uuid'] = null;
      } else if (account_assigned !== undefined && String(account_assigned) !== String(entry.account_assigned || '')) {
        if (!isBankOwned) {
          return res.status(409).json({
            success: false,
            message: 'This bank row reuses a confirmed Diary transaction. Change/reopen the Diary entry instead.',
          });
        }

        const amount = Number(entry.credit > 0 ? entry.credit : entry.debit);
        const source = `${BUSINESS_SOURCES.BANK_STATEMENT}:${stmt.statement_uuid}:${entry.entry_uuid}`;
        const [bankLedger, assignedAcct] = await Promise.all([
          resolveStatementBankLedger(stmt),
          resolveAssignedCounterparty(account_assigned),
        ]);
        const posting = entry.direction === 'in'
          ? await upsertBalancedTransaction({
              amount,
              debitAccount: bankLedger.uuid,
              creditAccount: assignedAcct.uuid,
              paymentMode: 'Bank',
              description: entry.description || account_assigned,
              transactionDate: entry.txn_date || new Date(),
              createdBy: req.user?.userName || 'bank_statement',
              source,
              reference: entry.ref_no || '',
            })
          : await upsertBalancedTransaction({
              amount,
              debitAccount: assignedAcct.uuid,
              creditAccount: bankLedger.uuid,
              paymentMode: 'Bank',
              description: entry.description || account_assigned,
              transactionDate: entry.txn_date || new Date(),
              createdBy: req.user?.userName || 'bank_statement',
              source,
              reference: entry.ref_no || '',
            });
        setFields['entries.$[e].transaction_uuid'] = posting.transaction.Transaction_uuid;
      }
    }

    await BankStatement.updateOne(
      { statement_uuid: req.params.uuid },
      { $set: setFields },
      { arrayFilters: [{ 'e.entry_uuid': req.params.entryUuid }] }
    );

    const updated = await BankStatement.findOne({ statement_uuid: req.params.uuid }).lean();
    return res.json({ success: true, result: updated });
  } catch (err) {
    logger.error({ err }, 'PUT /bank-statement/:uuid/entry/:entryUuid');
    return res.status(err?.statusCode || 500).json({ success: false, message: err.message || 'Internal server error' });
  }
});

// POST /api/bank-statement/:uuid/entry/:entryUuid/confirm
router.post('/:uuid/entry/:entryUuid/confirm', async (req, res) => {
  try {
    const { confirmed_by } = req.body;
    const stmt = await BankStatement.findOne({ statement_uuid: req.params.uuid });
    if (!stmt) return res.status(404).json({ success: false, message: 'Statement not found' });

    const entry = (stmt.entries || []).find((e) => e.entry_uuid === req.params.entryUuid);
    if (!entry) return res.status(404).json({ success: false, message: 'Entry not found' });

    // An overlapping TXT/CSV/PDF upload must never create another journal row.
    const overlap = await findPreviouslyConfirmedStatementMovement(stmt, entry);
    if (overlap.ambiguous) {
      return res.status(409).json({ success: false,
        message: 'Multiple older statement movements match this entry. Review before posting.' });
    }
    if (overlap.match) {
      entry.transaction_uuid = overlap.match.transaction.Transaction_uuid;
      entry.entry_status = 'confirmed';
      entry.match_status = 'manual';
      entry.account_assigned = overlap.match.previous.account_assigned || entry.account_assigned;
      entry.matched_party = overlap.match.previous.matched_party || entry.matched_party;
      await stmt.save();
      return res.json({ success: true, message: 'Already present in a previous bank statement; existing ledger entry linked without posting again', result: stmt });
    }

    // Prefer an already-confirmed Diary transaction when this row was matched to
    // one. This path predates the generic transaction-level reconciliation below
    // and keeps those explicit links authoritative.
    if (entry.matched_diary_uuid && entry.matched_diary_entry_uuid) {
      const diary = await DiaryDraft.findOne({ diary_uuid: entry.matched_diary_uuid }).lean();
      const diaryEntry = (diary?.entries || []).find(
        (e) => String(e.entry_uuid) === String(entry.matched_diary_entry_uuid)
      );
      if (diaryEntry?.transaction_uuid) {
        const diaryTxn = await Transaction.findOne({ Transaction_uuid: diaryEntry.transaction_uuid }).lean();
        if (diaryTxn) {
          // Remove a stale bank-owned duplicate if an older confirmation created
          // one before this Diary link was established.
          if (entry.transaction_uuid && entry.transaction_uuid !== diaryTxn.Transaction_uuid) {
            const oldTxn = await Transaction.findOne({ Transaction_uuid: entry.transaction_uuid }).lean();
            const oldSource = String(oldTxn?.Source || '');
            if (oldSource === BUSINESS_SOURCES.BANK_STATEMENT ||
                oldSource.startsWith(`${BUSINESS_SOURCES.BANK_STATEMENT}:`)) {
              await reverseAndDeleteTransaction({ Transaction_uuid: entry.transaction_uuid });
            }
          }

          entry.entry_status = 'confirmed';
          entry.transaction_uuid = diaryTxn.Transaction_uuid;
          entry.match_status = entry.match_status === 'unmatched' ? 'manual' : entry.match_status;
          await stmt.save();
          return res.json({ success: true, message: 'Linked to matched Diary transaction', result: stmt });
        }
      }
    }

    if (!entry.account_assigned) {
      return res.status(400).json({ success: false, message: 'Assign an account before confirming' });
    }

    const ensured = await ensureBankEntryInLedger({
      stmt,
      entry,
      actor: confirmed_by || req.user?.userName || 'bank_statement',
    });

    if (ensured.mode === 'ambiguous') {
      return res.status(409).json({
        success: false,
        message: 'More than one matching ledger transaction was found. Review this row before confirming to avoid a duplicate.',
        candidates: ensured.matches,
      });
    }
    if (ensured.mode === 'skipped') {
      return res.status(400).json({ success: false, message: 'Bank entry could not be posted to the ledger.' });
    }

    await stmt.save();
    const message = ensured.mode === 'linked'
      ? 'Linked to existing ledger transaction'
      : ensured.mode === 'reposted'
      ? 'Confirmed entry repaired and posted to the bank ledger'
      : 'Transaction created/linked';

    return res.json({ success: true, message, result: stmt });
  } catch (err) {
    logger.error({ err }, 'POST /bank-statement/:uuid/entry/:entryUuid/confirm');
    return res.status(err?.statusCode || 500).json({ success: false, message: err.message || 'Internal server error' });
  }
});

router.post('/:uuid/repair-import-directions', async (req, res) => {
  try {
    const stmt = await BankStatement.findOne({ statement_uuid: req.params.uuid });
    if (!stmt) return res.status(404).json({ success: false, message: 'Statement not found' });
    const stats = { repaired: 0, confirmed_needs_review: 0, unresolved: 0, newly_matched: 0 };
    const repairable = [];
    for (const entry of stmt.entries || []) {
      const correction = repairImportedBankDirection(entry);
      if (!correction) continue;
      if (entry.entry_status === 'confirmed' || entry.transaction_uuid) {
        stats.confirmed_needs_review += 1;
        continue;
      }
      if (entry.entry_status === 'rejected') continue;
      Object.assign(entry, correction);
      // Any previously inferred match was scored using the wrong direction.
      if (entry.match_status === 'matched') {
        entry.match_status = 'unmatched';
        entry.match_score = 0;
        entry.matched_diary_uuid = null;
        entry.matched_diary_entry_uuid = null;
        entry.matched_party = '';
      }
      repairable.push(entry);
      stats.repaired += 1;
    }
    // Link already-posted Day Book/ledger transactions before asking anyone to
    // post a bank row. This is independent of confirmed-row ledger repair, so
    // a handful of historical conflicts do not block finding existing entries.
    const bankLedger = await resolveStatementBankLedgerEvidence(stmt);
    const linked = bankLedger
      ? await autoLinkExistingLedgerTransactions(stmt, bankLedger)
      : { linked: 0, ambiguous: 0 };
    stats.already_in_ledger = linked.linked;
    stats.ambiguous_ledger_matches = linked.ambiguous;

    const usedDiaryEntries = new Set((stmt.entries || [])
      .filter((entry) => entry.match_status === 'matched' && entry.matched_diary_entry_uuid)
      .map((entry) => String(entry.matched_diary_entry_uuid)));
    const candidates = (stmt.entries || []).filter((entry) =>
      entry.entry_status === 'pending' && !entry.transaction_uuid &&
      entry.match_status === 'unmatched'
    );
    if (candidates.length) {
      await autoMatchEntries(candidates);
      for (const entry of candidates) {
        if (entry.match_status !== 'matched') continue;
        const diaryUuid = String(entry.matched_diary_entry_uuid || '');
        if (!diaryUuid || usedDiaryEntries.has(diaryUuid)) {
          entry.match_status = 'unmatched';
          entry.match_score = 0;
          entry.matched_diary_uuid = null;
          entry.matched_diary_entry_uuid = null;
          entry.matched_party = '';
          continue;
        }
        usedDiaryEntries.add(diaryUuid);
        stats.newly_matched += 1;
      }
    }
    if (repairable.length || linked.linked || stats.newly_matched) {
      stmt.markModified('entries');
      await stmt.save();
    }
    stats.genuinely_unmatched = (stmt.entries || []).filter((entry) =>
      entry.entry_status === 'pending' && entry.match_status === 'unmatched'
    ).length;
    return res.json({ success: true, result: stmt, repair: stats });
  } catch (err) {
    logger.error({ err }, 'POST /bank-statement/:uuid/repair-import-directions');
    return res.status(500).json({ success: false, message: 'Could not repair imported bank directions' });
  }
});

router.post('/:uuid/sync-ledger', async (req, res) => {
  try {
    const stmt = await BankStatement.findOne({ statement_uuid: req.params.uuid });
    if (!stmt) return res.status(404).json({ success: false, message: 'Statement not found' });

    const stats = { verified: 0, linked: 0, created: 0, reposted: 0, ambiguous: 0, skipped: 0 };
    const bankLedgerEvidence = await resolveStatementBankLedgerEvidence(stmt);
    const autoLinked = bankLedgerEvidence
      ? await autoLinkExistingLedgerTransactions(stmt, bankLedgerEvidence)
      : { linkedEntryUuids: [], linked: 0, ambiguous: 0 };
    if (bankLedgerEvidence) {
      stmt.ledger_account_uuid = bankLedgerEvidence.uuid;
      stmt.ledger_account_name = bankLedgerEvidence.name;
    }
    stats.linked += autoLinked.linked;
    stats.ambiguous += autoLinked.ambiguous;
    const autoLinkedEntryUuids = new Set(autoLinked.linkedEntryUuids);

    for (const entry of stmt.entries || []) {
      if (entry.entry_status !== 'confirmed') continue;
      if (autoLinkedEntryUuids.has(entry.entry_uuid)) continue;

      const result = await ensureBankEntryInLedger({
        stmt,
        entry,
        actor: req.body?.synced_by || req.user?.userName || 'bank_statement_sync',
      });

      if (Object.prototype.hasOwnProperty.call(stats, result.mode)) stats[result.mode] += 1;
      else stats.skipped += 1;
    }

    await stmt.save();
    return res.json({
      success: true,
      message: 'Confirmed bank entries synchronized with the ledger',
      result: stmt,
      sync: stats,
    });
  } catch (err) {
    logger.error({ err }, 'POST /bank-statement/:uuid/sync-ledger');
    return res.status(err?.statusCode || 500).json({ success: false, message: err.message || 'Internal server error' });
  }
});

// DELETE /api/bank-statement/:uuid
router.delete('/:uuid', async (req, res) => {
  try {
    const stmt = await BankStatement.findOne({ statement_uuid: req.params.uuid });
    if (!stmt) return res.status(404).json({ success: false, message: 'Statement not found' });

    for (const entry of stmt.entries || []) {
      if (!entry.transaction_uuid) continue;
      const txn = await Transaction.findOne({ Transaction_uuid: entry.transaction_uuid }).lean();
      const source = String(txn?.Source || '');
      if (source === BUSINESS_SOURCES.BANK_STATEMENT || source.startsWith(`${BUSINESS_SOURCES.BANK_STATEMENT}:`)) {
        await reverseAndDeleteTransaction({ Transaction_uuid: entry.transaction_uuid });
      }
    }

    await BankStatement.deleteOne({ statement_uuid: req.params.uuid });
    return res.json({ success: true, message: 'Statement deleted; bank-owned postings reversed' });
  } catch (err) {
    logger.error({ err }, 'DELETE /bank-statement/:uuid');
    return res.status(err?.statusCode || 500).json({ success: false, message: err.message || 'Internal server error' });
  }
});

module.exports = router;
// Exposed for unit testing — the parsing/matching logic is otherwise only
// reachable through the multipart upload routes above.
module.exports.toAmt = toAmt;
module.exports.parseDateStr = parseDateStr;
module.exports.normHeader = normHeader;
module.exports.parseSbiCsv = parseSbiCsv;
module.exports.parseSbiPdfText = parseSbiPdfText;
module.exports.parseSbiTextFormat = parseSbiTextFormat;
module.exports.repairImportedBankDirection = repairImportedBankDirection;
module.exports.autoMatchEntries = autoMatchEntries;
module.exports.summarizeImportedBankEntries = summarizeImportedBankEntries;
module.exports.chooseCustomerCounterparty = chooseCustomerCounterparty;
module.exports.chooseBankLedgerDoc = chooseBankLedgerDoc;
module.exports.scoreBankLedgerName = scoreBankLedgerName;
module.exports.inferStatementBankLedgerFromLinkedTransactions = inferStatementBankLedgerFromLinkedTransactions;
module.exports.repairConfirmedBankStatementsWithEvidence = repairConfirmedBankStatementsWithEvidence;
module.exports.transactionJournalMatchesBankEntry = transactionJournalMatchesBankEntry;
module.exports.transactionMatchesBankEntry = transactionMatchesBankEntry;
module.exports.utcDayDistance = utcDayDistance;
module.exports.counterpartyLineForBankEntry = counterpartyLineForBankEntry;
module.exports.selectClosestLedgerMatch = selectClosestLedgerMatch;
module.exports.findExistingLedgerTransaction = findExistingLedgerTransaction;
module.exports.autoLinkExistingLedgerTransactions = autoLinkExistingLedgerTransactions;
module.exports.inferStatementBankLedgerFromPendingEntries = inferStatementBankLedgerFromPendingEntries;
module.exports.resolveStatementBankLedgerEvidence = resolveStatementBankLedgerEvidence;

module.exports.sameStatementMovement = sameStatementMovement;
module.exports.sameImportedBank = sameImportedBank;
