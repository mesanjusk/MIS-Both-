import { describe, expect, test } from 'vitest';
import { addOption, addRow, emptyTable, filterRows, moveOption, payload, removeOption, summary, updateRow } from './itemPricesModel';

const table = {
  ...emptyTable(),
  revision: 3,
  options: [{ key: 'size', name: 'Size', ask: true }, { key: 'gsm', name: 'GSM', ask: true }, { key: 'colour', name: 'Printing colour', ask: false }],
  rows: [
    { rowUuid: 'a', values: { size: '8 X 10', gsm: '250', colour: '4 colour' }, qty: 1000, rate: 3300, days: 3, cost: 2000 },
    { rowUuid: 'b', values: { size: '6 X 4', gsm: '300', colour: '4 colour' }, qty: 1000, rate: 960, days: 4, cost: 600 },
  ],
};

describe('options & prices model', () => {
  test('summary for the item screen', () => {
    expect(summary(null)).toMatch(/not as new items/);
    expect(summary(table)).toBe('2 price rows · Fixed rate per pack · Inches · asks Size, GSM');
  });

  test('options: add with a unique key, reorder, remove with their values', () => {
    let t = addOption(table, 'Lamination');
    expect(t.options.at(-1)).toEqual({ key: 'lamination', name: 'Lamination', ask: true });
    expect(addOption(t, 'lamination')).toBe(t);
    t = moveOption(t, 'gsm', -1);
    expect(t.options.map((o) => o.key).slice(0, 2)).toEqual(['gsm', 'size']);
    t = removeOption(t, 'colour');
    expect(t.rows[0].values).toEqual({ size: '8 X 10', gsm: '250' });
  });

  test('rows: copy, edit one value, search', () => {
    let t = addRow(table, table.rows[0]);
    expect(t.rows[2].rowUuid).toBeUndefined();
    t = updateRow(t, 2, { values: { size: '7 X 4' }, rate: '700' });
    expect(t.rows[2].values).toEqual({ size: '7 X 4', gsm: '250', colour: '4 colour' });
    expect(filterRows(t.rows, '6 x 4').map((r) => r.index)).toEqual([1]);
    expect(filterRows(t.rows, '').length).toBe(3);
  });

  test('payload carries the revision and every row', () => {
    const p = payload(table);
    expect(p.expectedRevision).toBe(3);
    expect(p.rows[1]).toMatchObject({ rowUuid: 'b', rate: 960, cost: 600, active: true });
  });
});
