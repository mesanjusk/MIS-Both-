// Bill / order lines priced from an item's "Options & prices". Models are mocked.
const lean = (v) => ({ lean: async () => v, select() { return this; } });
const mockItems = { find: jest.fn() };
const mockTables = { find: jest.fn() };
jest.mock('../../src/repositories/items', () => mockItems);
jest.mock('../../src/repositories/itemPriceTable', () => mockTables);

const { checkLinePrices, isPriceAdmin, LinePriceError } = require('../../src/services/linePriceCheck');
const { normalizeItems } = require('../../src/utils/orderHelpers');

const table = {
  itemUuid: 'art', status: 'active', mode: 'pack', sizeUnit: 'in',
  options: [{ key: 'size', name: 'Size', ask: true }, { key: 'side', name: 'Print Side', ask: true }],
  rows: [
    { rowUuid: 'r1', values: { size: '8 X 10', side: 'Front Back' }, qty: 1000, rate: 3300, days: 3, cost: 2100, active: true },
    { rowUuid: 'r2', values: { size: '6 X 4', side: 'Single Side' }, qty: 1000, rate: 600, days: 4, active: true },
  ],
};
const choice = { values: { size: '8 X 10', side: 'Front Back' } };
const line = (over = {}) => ({ Item: 'Art Card', Quantity: 1500, Rate: 3.3, Amount: 4950, Priority: 'Normal', Remark: '', priceChoice: choice, ...over });

beforeEach(() => {
  jest.clearAllMocks();
  mockItems.find.mockReturnValue(lean([{ Item_uuid: 'art', Item_name: 'Art Card' }, { Item_uuid: 'pen', Item_name: 'Pen' }]));
  mockTables.find.mockReturnValue(lean([table]));
});

test('normalizeItems keeps only the picked options, never server fields', () => {
  const [out] = normalizeItems([{ Item: 'Art Card', Quantity: 1, Rate: 1, Amount: 1,
    priceChoice: { itemUuid: 'other', values: { size: '8 X 10', $where: 'x', 'a.b': 'y' }, quotedRate: 0.01, rateChanged: false, width: 3 } }]);
  expect(out.priceChoice).toEqual({ values: { size: '8 X 10' }, width: 3 });
  expect(normalizeItems([{ Item: 'Pen', Quantity: 1, Rate: 1, Amount: 1 }])[0].priceChoice).toBeUndefined();
});

test('a quoted line is stored with the price-list rate and summary', async () => {
  const [out] = await checkLinePrices([line()], { admin: false });
  expect(out.Amount).toBe(4950);
  expect(out.priceChoice).toMatchObject({ itemUuid: 'art', quotedAmount: 4950, quotedRate: 3.3, rowUuid: 'r1', days: 3, rateChanged: false });
  expect(out.priceChoice.summary).toContain('8 X 10');
  expect(JSON.stringify(out)).not.toContain('2100');
});

test('staff cannot change a rate the price list filled; admins can and the line says so', async () => {
  await expect(checkLinePrices([line({ Rate: 3, Amount: 4500 })], { admin: false })).rejects.toMatchObject({ statusCode: 403 });
  const [out] = await checkLinePrices([line({ Rate: 3, Amount: 4500 })], { admin: true, user: 'Boss' });
  expect(out).toMatchObject({ Rate: 3, Amount: 4500 });
  expect(out.priceChoice).toMatchObject({ rateChanged: true, changedBy: 'Boss', quotedAmount: 4950 });
});

test('staff must pick options for a priced item, unless the line is already on the order', async () => {
  const typed = line({ priceChoice: undefined });
  await expect(checkLinePrices([typed], { admin: false })).rejects.toBeInstanceOf(LinePriceError);
  await expect(checkLinePrices([typed], { admin: false, previous: [{ Item: 'Art Card', Rate: 3.3 }] })).resolves.toHaveLength(1);
  await expect(checkLinePrices([typed], { admin: true })).resolves.toHaveLength(1);
  // Items without a price list, or without a rate yet, are untouched.
  const others = [{ Item: 'Pen', Quantity: 2, Rate: 10, Amount: 20 }, line({ priceChoice: undefined, Rate: 0, Amount: 0 })];
  await expect(checkLinePrices(others, { admin: false })).resolves.toEqual(others);
});

test('the item comes from the line name, not from the browser', async () => {
  const sneaky = { Item: 'Pen', Quantity: 1500, Rate: 0.4, Amount: 600, priceChoice: { itemUuid: 'art', values: { size: '6 X 4', side: 'Single Side' } } };
  // Pen has no price list, so Art Card's price list is never used for it.
  await expect(checkLinePrices([sneaky], { admin: false })).rejects.toThrow('Pen has no options and prices');
  expect(mockTables.find.mock.calls[0][0].itemUuid.$in).toEqual(['pen']);
});

test('choices not in the list are typed by hand; incomplete choices are refused for staff', async () => {
  const [hand] = await checkLinePrices([line({ priceChoice: { values: { size: '9 X 9', side: 'Front Back' } }, Rate: 5, Amount: 7500 })], { admin: false });
  expect(hand.priceChoice).toMatchObject({ noPrice: true });
  await expect(checkLinePrices([line({ priceChoice: { values: { size: '8 X 10' } } })], { admin: false }))
    .rejects.toThrow('Choose Print Side');
  const [stale] = await checkLinePrices([line({ priceChoice: { values: { size: '8 X 10' } } })], { admin: true });
  expect(stale.priceChoice.stale).toBe(true);
});

test('isPriceAdmin follows requireAdmin', () => {
  expect(isPriceAdmin({ user: { userGroup: 'Admin User' } })).toBe(true);
  expect(isPriceAdmin({ user: { userGroup: 'Office User' } })).toBe(false);
});
