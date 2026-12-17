// Options & prices inside an item: Excel paste, narrowing choices, pricing.
const { normalizeTable, parsePastedTable, choicesFor, quote, publicTable, matchKey } = require('../../src/utils/itemPriceTable');

// A slice of a real art card price list, as copied from Excel.
const HEAD = ['Paper Type', 'gsm', 'size', 'Print Side', 'Printing Color', 'Lamination Side', 'Lamination Type', 'Quantity', 'rate', 'Dispatch Days', 'Proceed'];
const DATA = [
  ['Artcard', '250', '6 X 4', 'Single Side', 'Multicolor-4-Color', 'Single Side', 'Gloss', '1000', '600', '4', ''],
  ['Artcard', '250', '8 X 10', 'Single Side', 'Multicolor-4-Color', 'Single Side', 'Gloss', '1000', '2200', '3', ''],
  ['Artcard', '250', '3.6 X 2.1', 'Single Side', 'Multicolor-4-Color', 'Single Side', 'Gloss', '1000', '290', '4', ''],
  ['Artcard', '250', '6 X 4', 'Front Back', 'Multicolor-4-Color-FB', 'Front Back', 'Gloss', '1000', '960', '4', ''],
  ['Artcard', '250', '8 X 10', 'Front Back', 'Multicolor-4-Color-FB', 'Front Back', 'Gloss', '1000', '3300', '3', ''],
  ['Artcard', '300', '8 X 10', 'Front Back', 'Multicolor-4-Color-FB', 'Front Back', 'Matt', '1000', '3900', '5', ''],
  ['Artcard', '300', '8 X 10', 'Front Back', 'Multicolor-4-Color-FB', 'Front Back', 'Gloss', '1000', '3700', '5', ''],
];
const PASTE = [HEAD, ...DATA].map((r) => r.join('\t')).join('\n');

describe('Excel paste', () => {
  test('reads options, asks size first and spots columns that follow print side', () => {
    const { table, errors, report } = parsePastedTable(PASTE, 'pack');
    expect(errors).toEqual([]);
    expect(table.rows).toHaveLength(7);
    expect(table.options.map((o) => o.name)).toEqual(['size', 'Paper Type', 'gsm', 'Print Side', 'Printing Color', 'Lamination Side', 'Lamination Type']);
    const ask = Object.fromEntries(table.options.map((o) => [o.name, o.ask]));
    expect(ask).toMatchObject({ size: true, gsm: true, 'Print Side': true, 'Printing Color': false, 'Lamination Side': false, 'Lamination Type': true });
    expect(report.options.find((o) => o.name === 'Printing Color').follows).toBe('Print Side');
    expect(report.skipped).toEqual(['Proceed']);
    expect(table.rows[4]).toMatchObject({ qty: 1000, rate: 3300, days: 3 });
  });

  test('needs a rate column and a quantity column for packs', () => {
    expect(parsePastedTable('a\tb\n1\t2', 'pack').error).toMatch(/Rate/);
    expect(parsePastedTable('size\trate\n6x4\t10', 'pack').error).toMatch(/Quantity/);
    expect(parsePastedTable('Material\tRate\nStar flex\t12', 'sqft').error).toBeUndefined();
  });

  test('duplicate choices and empty answers are reported', () => {
    const dup = [HEAD, DATA[0], DATA[0]].map((r) => r.join('\t')).join('\n');
    expect(parsePastedTable(dup).errors.join(' ')).toMatch(/Rows 1 and 2 have the same choices/);
    const blank = [HEAD, ['Artcard', '', '6 X 4', 'Single Side', 'x', 'Single Side', 'Gloss', '1000', '600', '4']].map((r) => r.join('\t')).join('\n');
    expect(parsePastedTable(blank).errors.join(' ')).toMatch(/gsm is empty/);
  });
});

describe('choices narrow in asking order', () => {
  const { table } = parsePastedTable(PASTE, 'pack');

  test('size first; GSM list depends on the size', () => {
    let c = choicesFor(table, {});
    expect(c.options[0]).toMatchObject({ name: 'size', values: ['6 X 4', '8 X 10', '3.6 X 2.1'], value: '' });
    expect(c.complete).toBe(false);
    c = choicesFor(table, { size: '8x10' });
    expect(c.options[0].value).toBe('8 X 10');
    expect(c.options[1]).toMatchObject({ name: 'Paper Type', value: 'Artcard' }); // only one: answered
    expect(c.options[2]).toMatchObject({ name: 'gsm', values: ['250', '300'], value: '' });
    c = choicesFor(table, { size: '8 x 10', gsm: '300' });
    expect(c.options.find((o) => o.name === 'Print Side').value).toBe('Front Back'); // one left: answered
    expect(c.options.find((o) => o.name === 'Lamination Type')).toMatchObject({ values: ['Matt', 'Gloss'], value: '' });
    expect(c.complete).toBe(false);
    c = choicesFor(table, { size: '8 x 10', gsm: '300', lamination_type: 'matt' });
    expect(c.complete).toBe(true);
    expect(c.options.find((o) => o.name === 'Lamination Type').value).toBe('Matt');
    expect(c.quantities).toEqual([1000]);
  });
});

describe('pricing', () => {
  const { table } = parsePastedTable(PASTE, 'pack');
  const pick = { size: '8 X 10', paper_type: 'Artcard', gsm: '250', print_side: 'Front Back', lamination_type: 'Gloss' };

  test('exact pack gives the row rate; bill rate is per piece', () => {
    const q = quote(table, { values: pick, qty: 1000 });
    expect(q).toMatchObject({ amount: 3300, rate: 3.3, days: 3, exactPack: true });
    expect(q.summary).toBe('8 X 10 · Artcard · 250 · Front Back · Multicolor-4-Color-FB · Front Back · Gloss');
  });

  test('other quantities use the 1000 rate per piece', () => {
    expect(quote(table, { values: pick, qty: 1500 })).toMatchObject({ amount: 4950, rate: 3.3, exactPack: false });
    expect(quote(table, { values: pick, qty: 500 })).toMatchObject({ amount: 1650, rate: 3.3 });
  });

  test('missing answers and unknown mixes are clear errors', () => {
    expect(quote(table, { values: { size: '8 X 10' }, qty: 1000 }).error).toMatch(/Choose/);
    const none = quote(table, { values: { ...pick, gsm: '170' }, qty: 1000 });
    expect(none.noRow).toBe(true);
    expect(quote(table, { values: pick, qty: 0 }).error).toMatch(/quantity/);
  });

  test('size unit shows in the summary', () => {
    const inches = { ...table, sizeUnit: 'in' };
    expect(quote(inches, { values: pick, qty: 1000 }).summary.startsWith('8 X 10 in · ')).toBe(true);
  });

  test('banner: rate per sq ft in feet, minimum sq ft per piece', () => {
    const { errors, table: flex } = normalizeTable({
      mode: 'sqft', sizeUnit: 'ft', options: [{ name: 'Material' }, { name: 'Finish' }],
      rows: [
        { values: { material: 'Star flex', finish: 'Eyelets' }, rate: 14, minSqft: 10 },
        { values: { material: 'Vinyl', finish: 'Eyelets' }, rate: 40 },
      ],
    });
    expect(errors).toEqual([]);
    expect(quote(flex, { values: { material: 'star flex', finish: 'eyelets' }, qty: 2, width: 6, height: 3 }))
      .toMatchObject({ amount: 504, rate: 252, sqft: 18, summary: '6 × 3 ft · Star flex · Eyelets' });
    expect(quote(flex, { values: { material: 'Star flex', finish: 'Eyelets' }, qty: 1, width: 2, height: 2 }))
      .toMatchObject({ amount: 140, sqft: 10 });
    expect(quote(flex, { values: { material: 'Vinyl', finish: 'Eyelets' }, qty: 1 }).error).toMatch(/feet/);
    const inches = { ...flex, sizeUnit: 'in' };
    expect(quote(inches, { values: { material: 'Vinyl', finish: 'Eyelets' }, qty: 1, width: 24, height: 36 })).toMatchObject({ sqft: 6, amount: 240 });
  });

  test('pieces: lower rate from a higher quantity', () => {
    const { table: mug } = normalizeTable({
      mode: 'piece', options: [{ name: 'Type' }],
      rows: [{ values: { type: 'White' }, qty: 1, rate: 150 }, { values: { type: 'White' }, qty: 50, rate: 120 }, { values: { type: 'White' }, qty: 10, rate: 135 }],
    });
    expect(quote(mug, { values: { type: 'White' }, qty: 5 })).toMatchObject({ amount: 750, rate: 150 });
    expect(quote(mug, { values: { type: 'White' }, qty: 20 })).toMatchObject({ amount: 2700, rate: 135 });
    expect(quote(mug, { values: { type: 'White' }, qty: 60 })).toMatchObject({ amount: 7200, rate: 120 });
    const { table: min } = normalizeTable({ mode: 'piece', options: [{ name: 'Type' }], rows: [{ values: { type: 'A' }, qty: 100, rate: 2 }] });
    expect(quote(min, { values: { type: 'A' }, qty: 50 }).error).toMatch(/Minimum quantity is 100/);
  });
});

describe('saving rules', () => {
  test('square-foot pricing needs feet or inches, rates must be above 0', () => {
    const { errors } = normalizeTable({ mode: 'sqft', options: [{ name: 'Material' }], rows: [{ values: { material: 'A' }, rate: 0 }] });
    expect(errors.join(' ')).toMatch(/feet or inches/);
    expect(errors.join(' ')).toMatch(/rate must be more than 0/);
  });

  test('cost is kept for admins only', () => {
    const { table } = normalizeTable({ mode: 'piece', options: [{ name: 'Type' }], rows: [{ values: { type: 'A' }, qty: 1, rate: 5, cost: 3 }] });
    expect(publicTable(table).rows[0].cost).toBeUndefined();
    expect(publicTable(table, { withCost: true }).rows[0].cost).toBe(3);
  });

  test('sizes match however they are typed', () => {
    expect(matchKey('8 X 10')).toBe(matchKey('8x10'));
    expect(matchKey('8 × 10')).toBe(matchKey(' 8  x 10 '));
  });
});
