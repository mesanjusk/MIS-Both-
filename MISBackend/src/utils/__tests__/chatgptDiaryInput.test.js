const { chatgptDiarySchema, toDraftEntries } = require('../chatgptDiaryInput');

const row = { party: 'Customer A', amount: 1200.50, direction: 'in', book: 'cash' };
const payload = (overrides = {}) => ({ date: '2026-09-21', entries: [row], ...overrides });

describe('ChatGPT diary upload', () => {
  test('accepts a real printed date and preserves separate cash/bank rows', () => {
    const input = chatgptDiarySchema.parse(payload({
      opening_balance: 5000,
      entries: [row, { party: 'Supplier B', amount: 350, direction: 'out', book: 'bank' }],
    }));
    const entries = toDraftEntries(input, () => 'test-uuid');
    expect(entries.map(({ book, direction, mode }) => ({ book, direction, mode }))).toEqual([
      { book: 'cash', direction: 'in', mode: 'cash' },
      { book: 'bank', direction: 'out', mode: 'bank' },
    ]);
    for (const entry of entries) {
      expect(entry.entry_status).toBe('draft');
      expect(entry.transaction_uuid).toBeNull();
      expect(entry.account_assigned).toBe('');
    }
  });

  test.each(['2026-02-30', '2026-9-21', '21/09/2026', ''])(
    'rejects invalid date %s', (date) => {
      expect(chatgptDiarySchema.safeParse(payload({ date })).success).toBe(false);
    }
  );

  test.each([
    { amount: 0 }, { amount: -100 }, { amount: 1.234 }, { amount: '100' },
    { direction: 'unknown' }, { book: 'other' }, { mode: 'upi' },
    { entry_status: 'confirmed' }, { transaction_uuid: 'x' },
    { account_assigned: 'x' }, { time: 'OB' }, { time: 'CB' },
    { party: ' ' }, { checked: 'yes' },
  ])('rejects invalid or privileged row fields %j', (override) => {
    expect(chatgptDiarySchema.safeParse(payload({ entries: [{ ...row, ...override }] })).success).toBe(false);
  });

  test('does not remove legitimate repeated amounts', () => {
    const input = chatgptDiarySchema.parse(payload({ entries: [row, row] }));
    let n = 0;
    const entries = toDraftEntries(input, () => String(++n));
    expect(entries).toHaveLength(2);
    expect(entries[0].entry_uuid).not.toBe(entries[1].entry_uuid);
  });

  test('rejects caller-supplied status and uploader', () => {
    expect(chatgptDiarySchema.safeParse(payload({ status: 'confirmed' })).success).toBe(false);
    expect(chatgptDiarySchema.safeParse(payload({ uploaded_by: 'anyone' })).success).toBe(false);
  });
});
