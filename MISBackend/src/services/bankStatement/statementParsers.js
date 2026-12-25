// Turns SBI statement files (CSV, PDF text, notepad text) into entries. No database access.
const { v4: uuid } = require('uuid');
const { parseAmount } = require('../../utils/money');

// --------------- helpers ---------------

const toAmt = parseAmount;

// Parse DD/MM/YYYY or DD-MM-YYYY or YYYY-MM-DD
function parseDateStr(str) {
  if (!str) return null;
  const s = str.trim();
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const d = new Date(`${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`);
    if (!isNaN(d.getTime())) return d;
  }
  // YYYY-MM-DD
  const ymd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) {
    const d = new Date(`${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`);
    if (!isNaN(d.getTime())) return d;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

// Normalise CSV header: trim, lowercase, collapse separators → underscore.
// A header with a trailing separator (e.g. "Ref No./Cheque No.") would
// otherwise collapse to "ref_no_cheque_no_" with a stray trailing
// underscore, silently breaking the row['ref_no_cheque_no'] lookup below
// for exactly the column name this parser documents as the expected format.
const normHeader = (h) => h.trim().toLowerCase().replace(/[\s\/\.\-]+/g, '_').replace(/[^a-z0-9_]/g, '').replace(/^_+|_+$/g, '');

// Parse SBI bank statement CSV
// Expected columns (in order): Txn Date, Value Date, Description, Ref No./Cheque No., Branch Code, Debit, Credit, Balance
function parseSbiCsv(text) {
  // Spreadsheet copy/paste uses tabs; accept it alongside comma-separated CSV.
  const separator = text.split('\n').some((line) => line.includes('\t') && /debit/i.test(line) && /credit/i.test(line))
    ? '\t' : ',';
  const lines = text.trim().split('\n').map((l) => l.trim()).filter(Boolean);

  // Find the header row (contains "txn" or "date" and "debit" and "credit")
  let headerIdx = -1;
  let headers = [];
  for (let i = 0; i < Math.min(lines.length, 20); i++) {
    const lower = lines[i].toLowerCase();
    if ((lower.includes('txn') || lower.includes('date')) && lower.includes('debit') && lower.includes('credit')) {
      headers = lines[i].split(separator).map(normHeader);
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    return { entries: [], error: 'Header row not found. Expected columns: Txn Date, Debit, Credit, Balance.' };
  }

  // Extract account name from lines before header (SBI puts it there)
  let accountName = '';
  for (let i = 0; i < headerIdx; i++) {
    const parts = lines[i].split(separator).map((p) => p.trim());
    const lower = lines[i].toLowerCase();
    if (lower.includes('account name') || lower.includes('acc name')) {
      accountName = parts[1] || parts[0] || '';
      break;
    }
    if (lower.includes('sbi') || lower.includes('state bank') || parts[1]) {
      accountName = accountName || parts[1] || '';
    }
  }

  const entries = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const vals = lines[i].split(separator);
    if (vals.length < 4) continue;

    const row = {};
    headers.forEach((h, idx) => { row[h] = (vals[idx] || '').trim(); });

    // Accept various header name forms
    const txnDateStr  = row['txn_date'] || row['date'] || row['transaction_date'] || '';
    const valDateStr  = row['value_date'] || row['val_date'] || txnDateStr;
    const description = row['description'] || row['narration'] || row['particulars'] || '';
    const refNo       = row['ref_no_cheque_no'] || row['ref_no'] || row['cheque_no'] || row['reference'] || row['bank_reference'] || '';
    const debit       = toAmt(row['debit'] || row['withdrawal'] || '0');
    const credit      = toAmt(row['credit'] || row['deposit'] || '0');
    const balance     = toAmt(row['balance'] || '0');

    if (!txnDateStr) continue;
    const txnDate = parseDateStr(txnDateStr);
    if (!txnDate) continue;
    if (!debit && !credit) continue;

    entries.push({
      entry_uuid:   uuid(),
      txn_date:     txnDate,
      value_date:   parseDateStr(valDateStr) || txnDate,
      description,
      ref_no:       refNo,
      debit,
      credit,
      balance,
      direction:    credit > 0 ? 'in' : 'out',
      match_status: 'unmatched',
    });
  }

  return { entries, error: null, accountName };
}

// Parse raw text extracted from SBI PDF bank statement.
// Handles both single-line-per-transaction and multi-line (one column per line) layouts.
function parseSbiPdfText(text) {
  const AMT_RE   = /([\d,]+\.\d{2})/g;
  const DATE_PAT = /\d{2}[\/\-]\d{2}[\/\-]\d{4}/g;

  let accountName = '';
  // Grab account name from header area
  const nameMatch = text.match(/(?:account\s*(?:name|holder)\s*[:\-]?\s*)([A-Z][A-Z\s]+)/i);
  if (nameMatch) accountName = nameMatch[1].trim();

  const entries = [];

  // ── Strategy 1: single-line rows (each txn on one line) ──────────────────
  // Matches lines that contain at least one DD/MM/YYYY date and at least 2 amounts
  const rawLines = text.split('\n').map((l) => l.trim()).filter(Boolean);

  for (const line of rawLines) {
    const dates = line.match(/\d{2}[\/\-]\d{2}[\/\-]\d{4}/g);
    if (!dates) continue;

    // Date must appear within the first 25 chars
    const firstDateIdx = line.indexOf(dates[0]);
    if (firstDateIdx > 25) continue;

    const txnDate   = parseDateStr(dates[0]);
    if (!txnDate) continue;
    const valueDate = dates[1] ? parseDateStr(dates[1]) : txnDate;

    // Strip dates, collect amounts
    let rest = line;
    for (const d of dates) rest = rest.replace(d, '');

    const allAmts = [];
    let m;
    const re = /([\d,]+\.\d{2})/g;
    while ((m = re.exec(rest)) !== null) allAmts.push(toAmt(m[1]));

    if (allAmts.length < 2) continue;

    const balance = allAmts[allAmts.length - 1];
    let debit = 0, credit = 0;
    if (allAmts.length >= 3) {
      debit  = allAmts[allAmts.length - 3];
      credit = allAmts[allAmts.length - 2];
    } else {
      credit = allAmts[0];
    }
    if (!debit && !credit) continue;

    const desc = rest.replace(/([\d,]+\.\d{2})/g, '').replace(/\s+/g, ' ').trim();

    entries.push({
      entry_uuid:   uuid(),
      txn_date:     txnDate,
      value_date:   valueDate || txnDate,
      description:  desc,
      ref_no:       '',
      debit,
      credit,
      balance,
      direction:    credit > 0 ? 'in' : 'out',
      match_status: 'unmatched',
    });
  }

  if (entries.length) return { entries, accountName, error: null };

  // ── Strategy 2: multi-line / column-per-line layout ───────────────────────
  // Some PDFs have each column on its own line. Collect all dates in the text
  // and pair them with the surrounding numbers.
  const allDateMatches = [...text.matchAll(/\d{2}[\/\-]\d{2}[\/\-]\d{4}/g)];
  const allAmtMatches  = [...text.matchAll(/([\d,]+\.\d{2})/g)];

  for (let di = 0; di < allDateMatches.length; di++) {
    const txnDate = parseDateStr(allDateMatches[di][0]);
    if (!txnDate) continue;

    // Look for a second date (value date) close by in the text
    const dtPos = allDateMatches[di].index;
    let valueDate = txnDate;
    if (di + 1 < allDateMatches.length && allDateMatches[di + 1].index - dtPos < 30) {
      valueDate = parseDateStr(allDateMatches[di + 1][0]) || txnDate;
      di++; // skip value date
    }

    // Find the 3 amounts that come immediately after this date in the text
    const nearAmts = allAmtMatches
      .filter((a) => a.index > dtPos && a.index < dtPos + 300)
      .map((a) => toAmt(a[1]));

    if (nearAmts.length < 2) continue;

    const balance = nearAmts[nearAmts.length - 1];
    let debit = 0, credit = 0;
    if (nearAmts.length >= 3) {
      debit  = nearAmts[nearAmts.length - 3];
      credit = nearAmts[nearAmts.length - 2];
    } else {
      credit = nearAmts[0];
    }
    if (!debit && !credit) continue;

    // Grab the text between the date position and the first amount position
    const firstAmtPos = allAmtMatches.find((a) => a.index > dtPos)?.index || dtPos;
    const desc = text.substring(dtPos + 10, firstAmtPos).replace(/\s+/g, ' ').trim();

    entries.push({
      entry_uuid:   uuid(),
      txn_date:     txnDate,
      value_date:   valueDate,
      description:  desc,
      ref_no:       '',
      debit,
      credit,
      balance,
      direction:    credit > 0 ? 'in' : 'out',
      match_status: 'unmatched',
    });
  }

  const error = entries.length ? null : 'No transactions found in PDF. Make sure it is an SBI bank statement.';
  return { entries, accountName, error };
}

// Parse SBI bank statement in fixed-width notepad/text format.
// Dates: "D Mon YYYY" or "DD Mon YYYY".  Direction: prefix "TO" = debit/out, "BY"/"INB" = credit/in.
function parseSbiTextFormat(text) {
  const MONTH_MAP = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11 };

  function parseSbiDate(str) {
    if (!str) return null;
    const m = str.trim().match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
    if (!m) return null;
    const month = MONTH_MAP[m[2].toLowerCase()];
    if (month === undefined) return null;
    return new Date(Date.UTC(Number(m[3]), month, Number(m[1])));
  }

  let accountName = '';
  const nameMatch = text.match(/account\s*(?:name|holder)?\s*[:\-]?\s*([A-Z][A-Z\s]{3,})/i);
  if (nameMatch) accountName = nameMatch[1].trim();

  const entries = [];
  for (const line of text.split('\n')) {
    const lineStr = line.trim();
    if (!lineStr) continue;

    const dateParts = [...lineStr.matchAll(/\b(\d{1,2}\s+[A-Za-z]{3}\s+\d{4})\b/g)];
    if (!dateParts.length) continue;

    const txnDate = parseSbiDate(dateParts[0][1]);
    if (!txnDate) continue;
    const valueDate = dateParts[1] ? (parseSbiDate(dateParts[1][1]) || txnDate) : txnDate;

    const amounts = [...lineStr.matchAll(/([\d,]+\.\d{2})/g)];
    if (amounts.length < 2) continue;

    const balance = toAmt(amounts[amounts.length - 1][1]);

    // A fixed-width SBI row normally contains only the populated debit OR
    // credit column plus balance. Never assume the penultimate amount is credit.
    const lastDate = dateParts[dateParts.length - 1];
    const lastDateEnd = lastDate.index + lastDate[0].length;
    const amountStart = amounts.length >= 3 ? amounts.length - 3 : amounts.length - 2;
    const firstAmtIdx = amounts[amountStart].index;
    let desc = lineStr.substring(lastDateEnd, firstAmtIdx).replace(/\s+/g, ' ').trim();
    desc = desc.replace(/\s+\d{6,}\s*$/, '').trim();

    const descUpper = desc.toUpperCase();
    const isDebit = /^(TO |BY DEBIT|DEBIT)/.test(descUpper) || /\/UPI\/DR\//.test(descUpper);
    const isCredit = /^(BY |INB |CREDIT|NEFT CR|IMPS CR)/.test(descUpper) || /\/UPI\/CR\//.test(descUpper);
    const movement = toAmt(amounts[amounts.length - 2][1]);
    let debit = 0;
    let credit = 0;
    if (amounts.length >= 3) {
      debit = toAmt(amounts[amounts.length - 3][1]);
      credit = movement;
    } else if (isDebit && !isCredit) {
      debit = movement;
    } else if (isCredit && !isDebit) {
      credit = movement;
    } else {
      // Ambiguous two-amount lines cannot safely be classified.
      continue;
    }
    if (!debit && !credit) continue;
    const direction = credit > 0 ? 'in' : 'out';
    const refMatch = desc.match(/(?:UPI\/(?:CR|DR)\/|NEFT\*[^*]+\*)([A-Z0-9]{8,})/i);

    entries.push({
      entry_uuid:   uuid(),
      txn_date:     txnDate,
      value_date:   valueDate,
      description:  desc,
      ref_no:       refMatch ? refMatch[1] : '',
      debit,
      credit,
      balance,
      direction,
      match_status: 'unmatched',
    });
  }

  const error = entries.length ? null : 'No transactions found in text format.';
  return { entries, accountName, error };
}

module.exports = {
  parseSbiPdfText,
  parseSbiTextFormat,
  parseSbiCsv,
  toAmt,
  parseDateStr,
  normHeader,
};
