const { z } = require('zod');

// Only source diary data is accepted. Account assignments and posting state are
// intentionally absent: they belong to the dashboard review workflow.
const money = z.number().finite().min(0).max(10000000000)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 0.0002,
    'Use at most two decimal places');
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const d = new Date(value + 'T00:00:00.000Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }, 'Use a real calendar date');
const entry = z.object({
  time: z.string().trim().max(40).optional().default(''),
  party: z.string().trim().min(1).max(250),
  amount: money.refine((n) => n > 0, 'Amount must be positive'),
  direction: z.enum(['in', 'out']),
  book: z.enum(['cash', 'bank']),
  mode: z.enum(['cash', 'bank', 'cheque', 'upi', 'neft']).optional(),
  checked: z.boolean().optional().default(false),
  notes: z.string().trim().max(1000).optional().default(''),
}).strict().superRefine((row, ctx) => {
  if (/^(OB|CB)$/i.test(row.time)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['time'],
      message: 'Opening and closing balances belong in the balance fields' });
  }
  if (row.mode && (row.book === 'cash') !== (row.mode === 'cash')) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mode'],
      message: 'Payment mode must agree with the selected book' });
  }
});

const chatgptDiarySchema = z.object({
  date: calendarDate,
  opening_balance: money.optional(),
  closing_balance: money.optional(),
  entries: z.array(entry).min(1).max(500),
}).strict();

function toDraftEntries(input, makeUuid) {
  return input.entries.map((row) => ({
    entry_uuid: makeUuid(),
    time_slot: row.time,
    party: row.party,
    amount: row.amount,
    direction: row.direction,
    book: row.book,
    mode: row.mode || row.book,
    checked: row.checked,
    notes: row.notes,
    account_assigned: '',
    entry_status: 'draft',
    transaction_uuid: null,
  }));
}

module.exports = { chatgptDiarySchema, toDraftEntries };
