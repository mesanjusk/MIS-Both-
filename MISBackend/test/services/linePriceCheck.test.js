// Bill / order lines priced from an item's "Options & prices". Models are mocked.
const lean = (v) => ({ lean: async () => v, select() { return this; } });
const mockItems = { find: jest.fn(), findOne: jest.fn() };
const mockTables = { find: jest.fn() };
const mockOptions = { find: jest.fn() };
const mockDesigns = { find: jest.fn() };
jest.mock('../../src/repositories/itemOption', () => mockOptions);
jest.mock('../../src/repositories/itemDesign', () => mockDesigns);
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
  mockOptions.find.mockReturnValue(lean([]));
  mockDesigns.find.mockReturnValue(lean([]));
  mockItems.findOne.mockReturnValue(lean(null));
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

describe('designs, add-ons and wedding card numbers', () => {
  const wedding = {
    Item_uuid: 'wed', Item_name: 'Wedding Card', Item_group: 'Wedding Card',
    weddingCardSubcategories: [{ code: 'BOX', label: 'Box Wedding Card' }, { code: 'M', label: 'SK (M)' }],
    weddingCardVariants: [
      { brand: 'BOX', code: '001', originalPrice: 20, markupPercent: 10, discountPercent: 0, printingCharge: 150, packingCharge: 50, designCharge: 300, nameLabelCharge: 2 },
      { brand: 'M', code: '501', originalPrice: 0, printingCharge: 100 },
      { brand: 'M', code: '999', originalPrice: 5, isDeleted: true },
    ],
  };
  const option = (id, amount, more = {}) => ({ optionUuid: id, name: id, scope: 'all', selection: 'one', status: 'active',
    choices: [{ choiceUuid: id + '0', label: 'Without', priceType: 'none', isDefault: true }, { choiceUuid: id + '1', label: 'With', priceType: 'per_piece', amount }], ...more });
  const ganesh = { designUuid: 'g', itemUuid: 'wed', cardRef: 'BOX:001', name: 'Ganesh', optionsOff: ['Acrylic'] };
  const card = (over = {}) => ({ Item: 'Box Wedding Card 001', Quantity: 200, Rate: 0, Amount: 0, Remark: '', ...over });

  beforeEach(() => {
    mockItems.findOne.mockReturnValue(lean(wedding));
    mockItems.find.mockReturnValue(lean([{ Item_uuid: 'vc', Item_name: 'Visiting Card', Item_group: 'Cards' }]));
    mockTables.find.mockReturnValue(lean([]));
    mockOptions.find.mockReturnValue(lean([option('Doori', 3), option('Acrylic', 10)]));
    mockDesigns.find.mockReturnValue(lean([ganesh]));
  });

  test('a card number is priced from its own card, with design, services and add-ons, and named by the server', async () => {
    const pick = { card: 'BOX:001', designUuid: 'g', services: ['printing', 'nameLabel'], addons: { Doori: ['Doori1'] } };
    // 22 x 200 = 4400, printing 150 x 2, name labels 2 x 200, doori 3 x 200.
    const [out] = await checkLinePrices([card({ Item: 'renamed since', Rate: 28.5, Amount: 5700, priceChoice: pick })], { admin: false });
    expect(out).toMatchObject({ Item: 'Box Wedding Card 001', Item_uuid: 'wed', Item_group: 'Wedding Card', Amount: 5700, Rate: 28.5 });
    expect(out.priceChoice).toMatchObject({ card: 'BOX:001', baseItem: 'Wedding Card', designName: 'Ganesh', base: 'card', quotedAmount: 5700, addonsAmount: 600, rateChanged: false });
    expect(out.priceChoice.summary).toBe('Ganesh · Printing · Name label · Doori: With');
    // Never the supplier price or the markup.
    expect(JSON.stringify(out)).not.toMatch(/originalPrice|markup/);
  });

  test('staff may agree another rate for a card; the line keeps both', async () => {
    const [out] = await checkLinePrices([card({ Rate: 25, Amount: 5000, priceChoice: { card: 'BOX:001' } })], { admin: false, user: 'Asha' });
    expect(out).toMatchObject({ Rate: 25, Amount: 5000 });
    expect(out.priceChoice).toMatchObject({ rateChanged: true, changedBy: 'Asha', quotedAmount: 5100, summary: 'Printing · Packing' });
  });

  test('a card without a price is typed by hand; an unknown card is refused', async () => {
    const [out] = await checkLinePrices([{ Item: 'x', Quantity: 100, Rate: 9, Amount: 900, priceChoice: { card: 'M:501', services: [] } }], { admin: false });
    expect(out).toMatchObject({ Item: 'Wedding Card SK (M) 501', Rate: 9, Amount: 900, priceChoice: { noPrice: true, summary: 'Without printing' } });
    await expect(checkLinePrices([card({ priceChoice: { card: 'M:999' } })], { admin: false })).rejects.toThrow('no longer in the wedding card list');
  });

  test('a typed card line without picks is left alone, and still belongs to the Wedding Card item', async () => {
    const [out] = await checkLinePrices([card({ Rate: 30, Amount: 6000 })], { admin: false });
    expect(out).toMatchObject({ Item: 'Box Wedding Card 001', Item_uuid: 'wed', Rate: 30, Amount: 6000 });
    expect(out.priceChoice).toBeUndefined();
  });

  test('an add-on switched off for the design cannot be billed with it, but an order that has it can be saved again', async () => {
    const pick = { card: 'BOX:001', designUuid: 'g', addons: { Acrylic: ['Acrylic1'] } };
    const line = card({ Rate: 35, Amount: 7000, priceChoice: pick });
    await expect(checkLinePrices([line], { admin: false })).rejects.toThrow('no longer available');
    const old = { ...line, priceChoice: { ...pick, values: {}, summary: 'as saved', quotedAmount: 7000 } };
    const [out] = await checkLinePrices([{ ...line, priceChoice: { ...pick, values: {} } }], { admin: false, previous: [old] });
    expect(out.priceChoice.summary).toBe('as saved');
  });

  test('any other item: add-ons go on top of the typed rate, a design alone changes nothing', async () => {
    mockDesigns.find.mockReturnValue(lean([{ designUuid: 'b', itemUuid: 'vc', cardRef: '', name: 'Doctor Blue', code: 'VC-1' }]));
    const vc = (over) => ({ Item: 'Visiting Card', Quantity: 100, Rate: 5, Amount: 500, ...over });
    const [plain, laminated] = await checkLinePrices([
      vc({ priceChoice: { values: {}, designUuid: 'b' } }), vc({ Rate: 8, Amount: 800, priceChoice: { values: {}, designUuid: 'b', baseRate: 5, addons: { Doori: ['Doori1'] } } }),
    ], { admin: false });
    expect(plain).toMatchObject({ Rate: 5, Amount: 500, priceChoice: { designName: 'Doctor Blue', summary: 'Doctor Blue (VC-1)' } });
    expect(plain.priceChoice.quotedAmount).toBeUndefined();
    expect(laminated.priceChoice).toMatchObject({ base: 'typed', quotedAmount: 800, addonsAmount: 300, rateChanged: false, summary: 'Doctor Blue (VC-1) · Doori: With' });
    // Signage is billed by the sq ft, so part quantities are normal.
    const [board] = await checkLinePrices([vc({ Quantity: 12.5, Rate: 8, Amount: 100, priceChoice: { values: {}, baseRate: 5, addons: { Doori: ['Doori1'] } } })], { admin: false });
    expect(board).toMatchObject({ Quantity: 12.5, Amount: 100, priceChoice: { quotedAmount: 100, rateChanged: false } });
  });

  test('a price list keeps its rule with add-ons on top: only admins change the rate', async () => {
    mockItems.find.mockReturnValue(lean([{ Item_uuid: 'art', Item_name: 'Art Card' }]));
    mockTables.find.mockReturnValue(lean([table]));
    const pick = { ...choice, addons: { Doori: ['Doori1'] } };
    const [out] = await checkLinePrices([line({ Rate: 6.3, Amount: 9450, priceChoice: pick })], { admin: false });
    expect(out.priceChoice).toMatchObject({ quotedAmount: 9450, addonsAmount: 4500, rowUuid: 'r1' });
    await expect(checkLinePrices([line({ priceChoice: pick })], { admin: false })).rejects.toMatchObject({ statusCode: 403 });
  });

  test('normalizeItems keeps designs, cards and add-ons, and drops anything else', () => {
    const [out] = normalizeItems([{ Item: 'x', Quantity: 1, Rate: 1, Amount: 1, priceChoice: { card: 'box:001', services: ['printing', 'hack'], designUuid: { $ne: 1 },
      addons: { Doori: 'Doori1', 'a.b': ['x'], $where: ['y'] }, baseRate: '7', quotedAmount: 1 } }]);
    expect(out.priceChoice).toEqual({ values: {}, card: 'BOX:001', services: ['printing'], addons: { Doori: ['Doori1'] }, baseRate: 7 });
  });
});
