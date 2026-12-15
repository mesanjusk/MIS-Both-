const express = require('express');
const router = express.Router();
const multer = require('multer');
const { requireAuth } = require('../middleware/auth');
const { v4: uuid } = require('uuid');
const { requireAdminOrOwner } = require('../middleware/authorize');
const { chatgptDiarySchema, toDraftEntries } = require('../utils/chatgptDiaryInput');
const DiaryDraft = require('../repositories/diaryDraft');
const Transaction = require('../repositories/transaction');
const Customer = require('../repositories/customer');
const BankStatement = require('../repositories/bankStatement');
const logger = require('../utils/logger');
const { resolve: resolveAccount, resolveLedgerEntity, getName: getAccountName } = require('../services/accountRegistry');
const {
  upsertBalancedTransaction,
  reverseAndDeleteTransaction,
} = require('../services/accountingPostingService');
const { extractCsvFromFile } = require('../services/geminiOcrService');
const { parseAmount: toAmt } = require('../utils/money');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    cb(new Error('Only JPG, PNG, WEBP, HEIC, or PDF files are allowed'));
  },
});

router.use(requireAuth);

// --------------- helpers ---------------

function parseCsv(text) {
  const lines = text.trim().split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  return lines.slice(1).map((line) => {
    const vals = line.split(',');
    const row = {};
    headers.forEach((h, i) => { row[h] = (vals[i] || '').trim(); });
    return row;
  });
}

const PAYMENT_MODE_MAP = { cash: 'Cash', cheque: 'Cheque', upi: 'UPI', neft: 'Bank', bank: 'Bank' };


// Match a diary posting against the actual debit/credit journal, not amount alone.
// A single strong match can be linked; multiple matches must be reviewed.
const dayDistance = (a, b) => {
  const x = new Date(a), y = new Date(b);
  if (Number.isNaN(x.getTime()) || Number.isNaN(y.getTime())) return Infinity;
  return Math.abs(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()) -
    Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate())) / 86400000;
};
const rounded = (amount) => Math.round(Number(amount || 0) * 100);
function matchesDiaryJournal(txn, entry, ledgerUuid, accountUuid) {
  const amount = rounded(entry.amount);
  if (!(amount > 0)) return false;
  const lines = txn.Journal_entry || [];
  const type = entry.direction === 'in' ? 'Debit' : 'Credit';
  const opposite = entry.direction === 'in' ? 'Credit' : 'Debit';
  return lines.some((line) => String(line.Account_id) === String(ledgerUuid) &&
      line.Type === type && rounded(line.Amount) === amount) &&
    lines.some((line) => String(line.Account_id) === String(accountUuid) &&
      line.Type === opposite && rounded(line.Amount) === amount);
}
async function findExistingDiaryPosting(draft, entry, ledgerUuid, accountUuid, reserved = new Set()) {
  const date = new Date(draft.diary_date);
  const from = new Date(date), to = new Date(date);
  from.setUTCHours(0, 0, 0, 0);
  from.setUTCDate(from.getUTCDate() - (entry.book === 'bank' ? 2 : 0));
  to.setUTCHours(0, 0, 0, 0);
  to.setUTCDate(to.getUTCDate() + (entry.book === 'bank' ? 3 : 1));
  const transactions = await Transaction.find({
    Transaction_date: { $gte: from, $lt: to },
    Total_Debit: { $gte: Number(entry.amount) - 0.005, $lte: Number(entry.amount) + 0.005 },
  }).lean();
  const candidates = transactions.filter((txn) =>
    !reserved.has(String(txn.Transaction_uuid)) &&
    matchesDiaryJournal(txn, entry, ledgerUuid, accountUuid) &&
    dayDistance(txn.Transaction_date, draft.diary_date) <= (entry.book === 'bank' ? 2 : 0));
  if (!candidates.length) return { transaction: null, ambiguous: false };
  const name = String(entry.party || '').trim().toLowerCase();
  const evidence = candidates.filter((txn) =>
    name.length >= 4 && String(txn.Description || '').toLowerCase().includes(name));
  const prioritized = evidence.length ? evidence : candidates;
  // Avoid silently pairing two identical amounts on the same account/day.
  if (prioritized.length !== 1) return { transaction: null, ambiguous: true };
  // A description/party hint or a bank-statement source is necessary to auto-link.
  const selected = prioritized[0];
  const bankOwned = String(selected.Source || '').startsWith('bank_statement');
  if (!evidence.length && !bankOwned) return { transaction: null, ambiguous: true };
  return { transaction: selected, ambiguous: false };
}

// --------------- account suggestion engine ---------------

async function suggestAccountsForEntries(entries) {
  if (!entries.length) return entries;

  const ledgerDocs = await Customer.find(
    { Customer_group: 'Bank and Account' },
    { Customer_name: 1 }
  ).lean();
  const ledgerMap = {};
  for (const doc of ledgerDocs) {
    if (doc.Customer_name) ledgerMap[doc.Customer_name.toLowerCase()] = doc.Customer_name;
  }

  const results = await DiaryDraft.aggregate([
    { $match: { status: 'confirmed' } },
    { $unwind: '$entries' },
    {
      $match: {
        'entries.entry_status':     'confirmed',
        'entries.account_assigned': { $ne: '' },
        'entries.party': {
          $in: entries.map((e) => new RegExp(`^${e.party.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')),
        },
      },
    },
    {
      $group: {
        _id: {
          party:     { $toLower: '$entries.party' },
          direction: '$entries.direction',
          book:      '$entries.book',
          account:   '$entries.account_assigned',
        },
        count:    { $sum: 1 },
        lastUsed: { $max: '$diary_date' },
      },
    },
    { $sort: { count: -1, lastUsed: -1 } },
  ]);

  const bestAccount = {};
  for (const r of results) {
    const key = `${r._id.party}|${r._id.direction}|${r._id.book}`;
    if (!bestAccount[key]) {
      bestAccount[key] = { account: r._id.account, count: r.count };
    }
  }

  return entries.map((e) => {
    const key = `${e.party.toLowerCase()}|${e.direction}|${e.book}`;
    const historyMatch = bestAccount[key];
    if (historyMatch) {
      return {
        ...e,
        account_assigned:  historyMatch.account,
        auto_suggested:    true,
        suggestion_source: `used ${historyMatch.count}x in past`,
      };
    }
    const nameMatch = ledgerMap[e.party.toLowerCase()];
    if (nameMatch) {
      return {
        ...e,
        account_assigned:  nameMatch,
        auto_suggested:    true,
        suggestion_source: 'party name matches account',
      };
    }
    return e;
  });
}

// --------------- routes ---------------

// POST /api/diary/upload-image  — OCR via Gemini, returns extracted csv_text
router.post('/upload-image', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }
    const csvText = await extractCsvFromFile(req.file.buffer, req.file.mimetype);
    return res.json({ success: true, csv_text: csvText });
  } catch (err) {
    logger.error({ err }, 'POST /diary/upload-image');
    const message = err.message?.includes('GEMINI_API_KEY')
      ? 'Gemini API key not configured on server'
      : err.message || 'OCR failed — please try again or upload CSV manually';
    return res.status(500).json({ success: false, message });
  }
});

// POST /api/diary/chatgpt-draft — draft only, never posts ledger transactions.
// No overwrite of existing drafts or confirmed diaries. The dashboard remains
// responsible for all accounting review and confirmation.
async function saveChatgptDraft(req, res) {
  const parsed = chatgptDiarySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false, message: 'Invalid diary data',
      issues: parsed.error.issues.map(({ path, message }) => ({ path, message })),
    });
  }
  const input = parsed.data;
  const date = new Date(input.date + 'T00:00:00.000Z');
  const end = new Date(date);
  end.setUTCDate(end.getUTCDate() + 1);
  const diaryUuid = uuid();
  try {
    // Fail closed if production could not install the cross-writer uniqueness index.
    const indexes = await DiaryDraft.collection.indexes();
    if (!indexes.some((i) => i.name === 'diary_date_key_unique' && i.unique === true)) {
      return res.status(503).json({ success: false, message: 'Diary date protection is not ready; try again later.' });
    }
    const existing = await DiaryDraft.findOne({
      diary_date: { $gte: date, $lt: end },
    }, { diary_uuid: 1, status: 1 }).lean();
    if (existing) {
      return res.status(409).json({
        success: false, message: 'A diary already exists for this date. Review it in MIS.',
        diary_uuid: existing.diary_uuid, status: existing.status,
        review_url: 'https://dash.sanjusk.in/accounts/day-book/' + existing.diary_uuid,
      });
    }
    const entries = await suggestAccountsForEntries(toDraftEntries(input, uuid));
    const draft = new DiaryDraft({
      diary_uuid: diaryUuid,
      diary_date: date,
      diary_date_key: input.date,
      status: 'draft',
      source: 'chatgpt',
      opening_balance_known: input.opening_balance !== undefined,
      closing_balance_known: input.closing_balance !== undefined,
      uploaded_by: req.user.userName || req.user.id,
      ...(input.opening_balance !== undefined ? { opening_balance: input.opening_balance } : {}),
      ...(input.closing_balance !== undefined ? { closing_balance: input.closing_balance } : {}),
      entries,
    });
    await draft.save();
    return res.status(201).json({
      success: true, message: 'Diary draft saved. Confirm in MIS.',
      diary_uuid: draft.diary_uuid, date: input.date, status: 'draft',
      review_url: 'https://dash.sanjusk.in/accounts/day-book/' + draft.diary_uuid,
      opening_balance_known: draft.opening_balance_known,
      closing_balance_known: draft.closing_balance_known,
      entry_count: entries.length,
      cash_count: entries.filter((row) => row.book === 'cash').length,
      bank_count: entries.filter((row) => row.book === 'bank').length,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({
        success: false, message: 'A diary already exists for this date. Review it in MIS.',
      });
    }
    logger.error({ err }, 'POST /diary/chatgpt-draft');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

router.post('/chatgpt-draft', requireAdminOrOwner, saveChatgptDraft);

// POST /api/diary/upload-csv
router.post('/upload-csv', async (req, res) => {
  try {
    const { csv_text, uploaded_by } = req.body;
    if (!csv_text || !uploaded_by) {
      return res.status(400).json({ success: false, message: 'csv_text and uploaded_by are required' });
    }

    const rows = parseCsv(csv_text);
    if (!rows.length) {
      return res.status(400).json({ success: false, message: 'No valid rows found in CSV' });
    }

    const dateStr = rows[0]?.date;
    if (!dateStr) {
      return res.status(400).json({ success: false, message: '"date" column missing in CSV' });
    }
    const diaryDate = new Date(dateStr);
    if (isNaN(diaryDate.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid date format — use YYYY-MM-DD' });
    }

    let openingBalance = 0;
    let closingBalance = 0;
    const entries = [];

    for (const row of rows) {
      const timeSlot = (row.time || '').toUpperCase();
      const amount = toAmt(row.amount);

      if (timeSlot === 'OB') { openingBalance = amount; continue; }
      if (timeSlot === 'CB') { closingBalance = amount; continue; }
      if (!row.party || !amount) continue;

      entries.push({
        entry_uuid:       uuid(),
        time_slot:        row.time || '',
        party:            row.party,
        amount,
        direction:        (row.direction || 'in').toLowerCase() === 'out' ? 'out' : 'in',
        book:             (row.book || 'cash').toLowerCase() === 'bank' ? 'bank' : 'cash',
        mode:             (row.mode || 'cash').toLowerCase(),
        checked:          (row.checked || '').toLowerCase() === 'yes',
        notes:            row.notes || '',
        account_assigned: '',
        entry_status:     'draft',
        transaction_uuid: null,
      });
    }

    if (!entries.length) {
      return res.status(400).json({ success: false, message: 'No valid entries found in CSV' });
    }

    const enrichedEntries = await suggestAccountsForEntries(entries);

    const dayStart = new Date(dateStr + 'T00:00:00.000Z');
    const dayEnd   = new Date(dateStr + 'T23:59:59.999Z');
    const existing = await DiaryDraft.findOne({ diary_date: { $gte: dayStart, $lte: dayEnd } });

    if (existing && existing.status === 'confirmed') {
      return res.status(409).json({ success: false, message: 'Diary for this date is already confirmed and cannot be re-uploaded.' });
    }

    if (existing?.source === 'chatgpt') {
      return res.status(409).json({ success: false, message: 'ChatGPT draft already exists. Review or edit it in Day Book.' });
    }
    if (existing) {
      existing.diary_date_key   = diaryDate.toISOString().slice(0, 10);
      existing.entries          = enrichedEntries;
      existing.opening_balance  = openingBalance;
      existing.closing_balance  = closingBalance;
      existing.uploaded_by      = uploaded_by;
      existing.status           = 'draft';
      await existing.save();
      return res.json({ success: true, message: 'Diary draft updated', result: existing });
    }

    const draft = new DiaryDraft({
      diary_uuid:      uuid(),
      diary_date:      diaryDate,
      diary_date_key:  diaryDate.toISOString().slice(0, 10),
      status:          'draft',
      uploaded_by,
      opening_balance: openingBalance,
      closing_balance: closingBalance,
      entries:         enrichedEntries,
    });
    await draft.save();
    return res.status(201).json({ success: true, message: 'Diary draft created', result: draft });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Diary already exists for this date' });
    logger.error({ err }, 'POST /diary/upload-csv');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/diary  — list all, newest first
router.get('/', async (req, res) => {
  try {
    const drafts = await DiaryDraft.find({}, { entries: 0 }).sort({ diary_date: -1 }).lean();
    return res.json({ success: true, result: drafts });
  } catch (err) {
    logger.error({ err }, 'GET /diary');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

async function getCashBankAccounts() {
  const docs = await Customer.find(
    { Customer_group: 'Bank and Account' },
    { Customer_name: 1, Customer_uuid: 1 }
  ).lean();
  const cashDocs = docs.filter((d) => d.Customer_name && /cash/i.test(d.Customer_name));
  const bankDocs = docs.filter((d) => d.Customer_name && !/cash/i.test(d.Customer_name));
  const cashUuids = cashDocs.map((d) => d.Customer_uuid).filter(Boolean);
  const bankUuids = bankDocs.map((d) => d.Customer_uuid).filter(Boolean);
  const cashNames = cashDocs.map((d) => d.Customer_name);
  const bankNames = bankDocs.map((d) => d.Customer_name);
  return {
    cashAccounts: cashUuids,
    cashNames,
    bankAccounts: bankUuids,
    bankNames,
    all: [...cashUuids, ...bankUuids, ...cashNames, ...bankNames],
  };
}

// GET /api/diary/ledger-dates
router.get('/ledger-dates', async (req, res) => {
  try {
    const now = new Date();
    const fyYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    const fyStart = new Date(`${fyYear}-04-01T00:00:00.000Z`);

    const { all: targetAccounts } = await getCashBankAccounts();
    if (!targetAccounts.length) {
      return res.json({ success: true, result: [] });
    }

    const dates = await Transaction.aggregate([
      {
        $match: {
          Transaction_date: { $gte: fyStart },
          'Journal_entry.Account_id': { $in: targetAccounts },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$Transaction_date' } },
        },
      },
      { $sort: { _id: -1 } },
    ]);

    return res.json({ success: true, result: dates.map((d) => d._id) });
  } catch (err) {
    logger.error({ err }, 'GET /diary/ledger-dates');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// GET /api/diary/ledger?date=YYYY-MM-DD
router.get('/ledger', async (req, res) => {
  try {
    const { date } = req.query;
    if (!date) return res.status(400).json({ success: false, message: 'date query param required (YYYY-MM-DD)' });

    const dayStart = new Date(`${date}T00:00:00.000Z`);
    const dayEnd   = new Date(`${date}T23:59:59.999Z`);

    const { cashAccounts, cashNames, bankAccounts, bankNames, all: targetAccounts } = await getCashBankAccounts();

    const txns = await Transaction.find({
      Transaction_date: { $gte: dayStart, $lte: dayEnd },
      'Journal_entry.Account_id': { $in: targetAccounts },
    })
      .sort({ Transaction_id: 1 })
      .lean();

    return res.json({ success: true, result: txns, meta: { cashAccounts, cashNames, bankAccounts, bankNames } });
  } catch (err) {
    logger.error({ err }, 'GET /diary/ledger');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/diary/create — create empty draft (no CSV needed, date optional)
router.post('/create', async (req, res) => {
  try {
    const { uploaded_by, diary_date, opening_balance, closing_balance } = req.body;
    if (!uploaded_by) return res.status(400).json({ success: false, message: 'uploaded_by required' });

    const date = diary_date ? new Date(diary_date) : null;
    if (date && !Number.isFinite(date.getTime())) return res.status(400).json({ success: false, message: 'Invalid diary date' });
    if (date) {
      const day = date.toISOString().slice(0, 10);
      const start = new Date(day + 'T00:00:00.000Z');
      const end = new Date(start); end.setUTCDate(end.getUTCDate() + 1);
      if (await DiaryDraft.exists({ diary_date: { $gte: start, $lt: end } })) return res.status(409).json({ success: false, message: 'Diary already exists for this date' });
    }
    const draft = new DiaryDraft({
      diary_uuid:      uuid(),
      diary_date:      date,
      ...(date ? { diary_date_key: date.toISOString().slice(0, 10) } : {}),
      status:          'draft',
      uploaded_by,
      opening_balance: toAmt(opening_balance),
      closing_balance: toAmt(closing_balance),
      entries:         [],
    });
    await draft.save();
    return res.status(201).json({ success: true, message: 'Diary draft created', result: draft });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Diary already exists for this date' });
    logger.error({ err }, 'POST /diary/create');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Read-only bank posting preview. Exact journal legs, account and amount must match;
// ambiguous candidates remain blocked rather than being marked confirmed.
router.get('/:uuid/bank-posting-preview', async (req, res) => {
  try {
    const draft = await DiaryDraft.findOne({ diary_uuid: req.params.uuid }).lean();
    if (!draft) return res.status(404).json({ success: false, message: 'Diary not found' });
    const { bankAccounts } = await getCashBankAccounts();
    const bankUuid = bankAccounts[0] || 'Bank';
    const reserved = new Set();
    const result = [];
    for (const entry of draft.entries || []) {
      if (entry.book !== 'bank' || entry.entry_status === 'rejected' || !entry.account_assigned) continue;
      const account = await resolveLedgerEntity(entry.account_assigned, { preferCustomer: true });
      if (account.name === account.uuid) continue;
      const match = await findExistingDiaryPosting(draft, entry, bankUuid, account.uuid, reserved);
      if (match.transaction && String(match.transaction.Source || '').startsWith('bank_statement')) {
        reserved.add(String(match.transaction.Transaction_uuid));
        result.push({ entry_uuid: entry.entry_uuid, status: 'bank_confirmed', transaction_uuid: match.transaction.Transaction_uuid });
      } else if (match.ambiguous) {
        result.push({ entry_uuid: entry.entry_uuid, status: 'review_required' });
      }
    }
    return res.json({ success: true, result });
  } catch (err) {
    logger.error({ err }, 'GET /diary/:uuid/bank-posting-preview');
    return res.status(500).json({ success: false, message: 'Could not check bank postings' });
  }
});

// GET /api/diary/:uuid
router.get('/:uuid', async (req, res) => {
  try {
    const draft = await DiaryDraft.findOne({ diary_uuid: req.params.uuid }).lean();
    if (!draft) return res.status(404).json({ success: false, message: 'Diary not found' });
    return res.json({ success: true, result: draft });
  } catch (err) {
    logger.error({ err }, 'GET /diary/:uuid');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PUT /api/diary/:uuid/entry/:entryUuid
router.put('/:uuid/entry/:entryUuid', async (req, res) => {
  try {
    const { account_assigned, entry_status, notes, amount } = req.body;
    const draft = await DiaryDraft.findOne({ diary_uuid: req.params.uuid });
    if (!draft) return res.status(404).json({ success: false, message: 'Diary not found' });
    if (draft.status === 'confirmed') {
      return res.status(400).json({ success: false, message: 'Diary is already confirmed' });
    }

    const setFields = {};
    if (account_assigned !== undefined) {
      setFields['entries.$[e].account_assigned'] = account_assigned;
      setFields['entries.$[e].auto_suggested']    = false;
      setFields['entries.$[e].suggestion_source'] = '';
    }
    if (entry_status !== undefined) setFields['entries.$[e].entry_status'] = entry_status;
    if (notes        !== undefined) setFields['entries.$[e].notes']        = notes;
    if (amount       !== undefined) {
      const parsedAmount = Number(amount);
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        return res.status(400).json({ success: false, message: 'Amount must be a positive number' });
      }
      setFields['entries.$[e].amount'] = parsedAmount;
    }

    await DiaryDraft.updateOne(
      { diary_uuid: req.params.uuid },
      { $set: setFields },
      { arrayFilters: [{ 'e.entry_uuid': req.params.entryUuid }] }
    );

    const updated = await DiaryDraft.findOne({ diary_uuid: req.params.uuid }).lean();
    return res.json({ success: true, result: updated });
  } catch (err) {
    logger.error({ err }, 'PUT /diary/:uuid/entry/:entryUuid');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/diary/:uuid/entry — add a new entry to a draft diary
router.post('/:uuid/entry', async (req, res) => {
  try {
    const draft = await DiaryDraft.findOne({ diary_uuid: req.params.uuid });
    if (!draft) return res.status(404).json({ success: false, message: 'Diary not found' });
    if (draft.status === 'confirmed') {
      return res.status(400).json({ success: false, message: 'Diary is confirmed. Reopen it first to add entries.' });
    }

    const { party, amount, direction, book, mode, notes } = req.body;
    if (!party || !amount) return res.status(400).json({ success: false, message: 'party and amount are required' });

    const newEntry = {
      entry_uuid:       uuid(),
      time_slot:        '',
      party:            party.trim(),
      amount:           toAmt(amount),
      direction:        direction === 'out' ? 'out' : 'in',
      book:             book === 'bank' ? 'bank' : 'cash',
      mode:             (mode || 'cash').toLowerCase(),
      checked:          false,
      notes:            notes || '',
      account_assigned: '',
      entry_status:     'draft',
      transaction_uuid: null,
    };

    const [enriched] = await suggestAccountsForEntries([newEntry]);
    draft.entries.push(enriched || newEntry);
    draft.markModified('entries');
    await draft.save();
    return res.json({ success: true, result: draft });
  } catch (err) {
    logger.error({ err }, 'POST /diary/:uuid/entry');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// PUT /api/diary/:uuid — update diary metadata (date, balances)
router.put('/:uuid', async (req, res) => {
  try {
    const { diary_date, opening_balance, closing_balance } = req.body;
    const draft = await DiaryDraft.findOne({ diary_uuid: req.params.uuid });
    if (!draft) return res.status(404).json({ success: false, message: 'Diary not found' });

    if (diary_date !== undefined) {
      const date = diary_date ? new Date(diary_date) : null;
      if (date && !Number.isFinite(date.getTime())) return res.status(400).json({ success: false, message: 'Invalid diary date' });
      const newKey = date ? date.toISOString().slice(0, 10) : undefined;
      const oldKey = draft.diary_date ? new Date(draft.diary_date).toISOString().slice(0, 10) : undefined;
      if (newKey !== oldKey && newKey) {
        const start = new Date(newKey + 'T00:00:00.000Z');
        const end = new Date(start); end.setUTCDate(end.getUTCDate() + 1);
        if (await DiaryDraft.exists({ _id: { $ne: draft._id }, diary_date: { $gte: start, $lt: end } })) return res.status(409).json({ success: false, message: 'Diary already exists for this date' });
      }
      draft.diary_date = date;
      if (newKey !== oldKey) draft.diary_date_key = newKey;
    }
    if (opening_balance !== undefined && opening_balance !== '') {
      draft.opening_balance = toAmt(opening_balance);
      draft.opening_balance_known = true;
    }
    if (closing_balance !== undefined && closing_balance !== '') {
      draft.closing_balance = toAmt(closing_balance);
      draft.closing_balance_known = true;
    }
    await draft.save();
    return res.json({ success: true, result: draft });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'Diary already exists for this date' });
    logger.error({ err }, 'PUT /diary/:uuid');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/diary/:uuid/reopen — reopen a confirmed diary for editing
router.post('/:uuid/reopen', async (req, res) => {
  try {
    const draft = await DiaryDraft.findOne({ diary_uuid: req.params.uuid });
    if (!draft) return res.status(404).json({ success: false, message: 'Diary not found' });
    if (draft.status !== 'confirmed') {
      return res.status(400).json({ success: false, message: 'Diary is not confirmed' });
    }
    draft.status = 'draft';
    for (const entry of draft.entries) {
      if (entry.entry_status !== 'confirmed') continue;

      const txnUuid = entry.transaction_uuid;
      if (txnUuid) {
        const postedTxn = await Transaction.findOne({ Transaction_uuid: txnUuid }).lean();
        const isOwned = String(postedTxn?.Source || '') === `diary:${draft.diary_uuid}:${entry.entry_uuid}`;
        if (isOwned) await reverseAndDeleteTransaction({ Transaction_uuid: txnUuid });

        // A bank statement row may have been matched to this diary transaction.
        // Reopening the diary invalidates that confirmation too; keep the match
        // metadata, but clear the financial link so it can be reconfirmed later.
        if (isOwned) await BankStatement.updateMany(
          { 'entries.transaction_uuid': txnUuid },
          {
            $set: {
              'entries.$[e].transaction_uuid': null,
              'entries.$[e].entry_status': 'pending',
            },
          },
          { arrayFilters: [{ 'e.transaction_uuid': txnUuid }] }
        );
      }

      entry.transaction_uuid = null;
      entry.entry_status = 'draft';
    }
    draft.markModified('entries');
    await draft.save();
    return res.json({ success: true, result: draft });
  } catch (err) {
    logger.error({ err }, 'POST /diary/:uuid/reopen');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// POST /api/diary/:uuid/confirm
router.post('/:uuid/confirm', async (req, res) => {
  try {
    const { confirmed_by } = req.body;
    const draft = await DiaryDraft.findOne({ diary_uuid: req.params.uuid });
    if (!draft) return res.status(404).json({ success: false, message: 'Diary not found' });
    if (draft.status === 'confirmed') {
      return res.status(400).json({ success: false, message: 'Diary is already confirmed' });
    }

    const { cashAccounts, bankAccounts } = await getCashBankAccounts();
    const cashUuid = cashAccounts[0] || 'Cash';
    const bankUuid = bankAccounts[0] || 'Bank';

    let created = 0;
    let linked = 0;
    const reserved = new Set();
    // Resolve all matches before writing: ambiguous rows must not cause partial posting.
    const prepared = [];
    for (const entry of draft.entries) {
      if (entry.entry_status === 'rejected') continue;
      if (!entry.account_assigned) continue;

      const ledgerAccountUuid = entry.book === 'bank' ? bankUuid : cashUuid;
      const assignedAcct = await resolveLedgerEntity(entry.account_assigned, { preferCustomer: true });
      if (assignedAcct.name === assignedAcct.uuid) {
        logger.error(`Diary confirm: cannot resolve name for account_assigned '${entry.account_assigned}' — skipping entry`);
        continue;
      }

      const existing = await findExistingDiaryPosting(
        draft, entry, ledgerAccountUuid, assignedAcct.uuid, reserved
      );
      if (existing.ambiguous) {
        return res.status(409).json({ success: false,
          message: `Possible duplicate for ${entry.party} (₹${entry.amount}). Review ledger transactions before confirming the diary.` });
      }
      if (existing.transaction) reserved.add(String(existing.transaction.Transaction_uuid));
      prepared.push({ entry, ledgerAccountUuid, assignedAcct, existing: existing.transaction });
    }
    for (const { entry, ledgerAccountUuid, assignedAcct, existing } of prepared) {
      if (existing) {
        entry.transaction_uuid = existing.Transaction_uuid;
        entry.entry_status = 'confirmed';
        linked++;
        continue;
      }
      const paymentMode = PAYMENT_MODE_MAP[entry.mode] || 'Cash';
      const description = [entry.party, entry.notes].filter(Boolean).join(' - ') || 'Diary entry';
      const source = `diary:${draft.diary_uuid}:${entry.entry_uuid}`;

      const posting = entry.direction === 'in'
        ? await upsertBalancedTransaction({
            amount: entry.amount,
            debitAccount: ledgerAccountUuid,
            creditAccount: assignedAcct.uuid,
            paymentMode,
            description,
            transactionDate: draft.diary_date || new Date(),
            createdBy: confirmed_by || req.user?.userName || 'diary',
            source,
          })
        : await upsertBalancedTransaction({
            amount: entry.amount,
            debitAccount: assignedAcct.uuid,
            creditAccount: ledgerAccountUuid,
            paymentMode,
            description,
            transactionDate: draft.diary_date || new Date(),
            createdBy: confirmed_by || req.user?.userName || 'diary',
            source,
          });

      entry.transaction_uuid = posting.transaction.Transaction_uuid;
      entry.entry_status = 'confirmed';
      created++;
    }

    draft.status = 'confirmed';
    draft.markModified('entries');
    await draft.save();
    return res.json({ success: true, message: `${created} transaction(s) created/updated; ${linked} existing ledger transaction(s) linked without duplicate posting`, result: draft });
  } catch (err) {
    logger.error({ err }, 'POST /diary/:uuid/confirm');
    return res.status(err?.statusCode || 500).json({ success: false, message: err.message || 'Internal server error' });
  }
});

// DELETE /api/diary/:uuid
router.delete('/:uuid', async (req, res) => {
  try {
    const draft = await DiaryDraft.findOne({ diary_uuid: req.params.uuid });
    if (!draft) return res.status(404).json({ success: false, message: 'Diary not found' });
    if (draft.status === 'confirmed') {
      return res.status(400).json({ success: false, message: 'Cannot delete a confirmed diary' });
    }
    await DiaryDraft.deleteOne({ diary_uuid: req.params.uuid });
    return res.json({ success: true, message: 'Diary draft deleted' });
  } catch (err) {
    logger.error({ err }, 'DELETE /diary/:uuid');
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

module.exports = router;
module.exports.saveChatgptDraft = saveChatgptDraft;

module.exports.matchesDiaryJournal = matchesDiaryJournal;
