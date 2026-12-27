// Options & prices routes. Models are mocked (no mongod in CI sandboxes).
const express = require('express');
const request = require('supertest');

let mockRole = 'admin';
jest.mock('../../src/middleware/auth', () => ({
  requireAuth: (req, _res, next) => { req.user = { userName: 'Tester', userGroup: mockRole }; next(); },
}));

const lean = (v) => ({ lean: async () => v, select() { return this; }, sort() { return this; } });
const mockItems = { find: jest.fn(), findOne: jest.fn(), updateOne: jest.fn(), updateMany: jest.fn() };
const mockTables = { find: jest.fn(), findOne: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn(), createIndexes: jest.fn(async () => {}) };
jest.mock('../../src/repositories/items', () => mockItems);
const mockOptions = { find: jest.fn() };
const mockDesigns = { find: jest.fn(), findOne: jest.fn(), aggregate: jest.fn(async () => []) };
jest.mock('../../src/repositories/itemOption', () => mockOptions);
jest.mock('../../src/repositories/itemDesign', () => mockDesigns);
jest.mock('../../src/repositories/itemPriceTable', () => mockTables);

const router = require('../../src/routes/ItemPrices');
const app = express();
app.use(express.json());
app.use(router);
app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ success: false, message: err.message }));

const card = { Item_uuid: 'art', Item_name: 'Art Card', Item_group: 'Printing', itemType: 'finished_item' };
const wedding = { Item_uuid: 'wed', Item_name: 'Wedding Card', Item_group: 'Wedding Card', itemType: 'finished_item' };
const ink = { Item_uuid: 'ink', Item_name: 'Ink', Item_group: 'Raw', itemType: 'raw_material' };
const body = {
  mode: 'pack', sizeUnit: 'in',
  options: [{ key: 'size', name: 'Size' }, { key: 'gsm', name: 'GSM' }],
  rows: [
    { values: { size: '8 X 10', gsm: '250' }, qty: 1000, rate: 3300, days: 3, cost: 2100 },
    { values: { size: '6 X 4', gsm: '250' }, qty: 1000, rate: 960, days: 4, cost: 600 },
  ],
};
const saved = { _id: 'x', priceTableUuid: 'pt', itemUuid: 'art', itemName: 'Art Card', revision: 2, status: 'active', mode: 'pack', sizeUnit: 'in',
  options: body.options.map((o) => ({ ...o, ask: true })),
  rows: body.rows.map((r, i) => ({ ...r, rowUuid: `00000000-0000-4000-8000-00000000000${i}`, active: true })) };

beforeEach(() => {
  jest.clearAllMocks();
  mockRole = 'admin';
  mockItems.findOne.mockImplementation(({ Item_uuid: id }) => lean([card, wedding, ink].find((i) => i.Item_uuid === id) || null));
  mockTables.create.mockImplementation(async (v) => ({ ...v, toObject: () => v }));
});

test('first save creates the table for the item and never writes Items', async () => {
  mockTables.findOne.mockReturnValue(lean(null));
  const res = await request(app).put('/for-item/art').send({ ...body, expectedRevision: 0 });
  expect(res.status).toBe(201);
  const created = mockTables.create.mock.calls[0][0];
  expect(created).toMatchObject({ itemUuid: 'art', itemName: 'Art Card', mode: 'pack', sizeUnit: 'in', revision: 1, createdBy: 'Tester' });
  expect(created.rows).toHaveLength(2);
  expect(mockItems.updateOne).not.toHaveBeenCalled();
  expect(mockItems.updateMany).not.toHaveBeenCalled();
});

test('save checks the revision and the rows', async () => {
  mockTables.findOne.mockReturnValue(lean(saved));
  let res = await request(app).put('/for-item/art').send({ ...body, expectedRevision: 1 });
  expect(res.status).toBe(409);
  res = await request(app).put('/for-item/art').send({ ...body, rows: [{ values: { size: '8 X 10' }, qty: 1000, rate: 0 }], expectedRevision: 2 });
  expect(res.status).toBe(400);
  expect(res.body.errors.join(' ')).toMatch(/GSM is empty/);
  mockTables.findOneAndUpdate.mockReturnValue(lean({ ...saved, revision: 3 }));
  res = await request(app).put('/for-item/art').send({ ...body, expectedRevision: 2 });
  expect(res.status).toBe(200);
  expect(mockTables.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: 'x', revision: 2 });
});

test('wedding cards and raw materials cannot get a table; only admins can save', async () => {
  mockTables.findOne.mockReturnValue(lean(null));
  expect((await request(app).put('/for-item/wed').send({ ...body, expectedRevision: 0 })).status).toBe(400);
  expect((await request(app).put('/for-item/ink').send({ ...body, expectedRevision: 0 })).status).toBe(400);
  mockRole = 'office user';
  expect((await request(app).put('/for-item/art').send({ ...body, expectedRevision: 0 })).status).toBe(403);
  expect((await request(app).post('/parse').send({ text: 'Size\tQty\tRate\n6x4\t1000\t600' })).status).toBe(403);
});

test('staff see rates but not cost; admins see cost', async () => {
  mockTables.findOne.mockReturnValue(lean(saved));
  mockRole = 'office user';
  let res = await request(app).get('/for-item/art');
  expect(res.body.result.table.rows[0].rate).toBe(3300);
  expect(res.body.result.table.rows[0].cost).toBeUndefined();
  mockRole = 'admin';
  res = await request(app).get('/for-item/art');
  expect(res.body.result.table.rows[0].cost).toBe(2100);
  expect(res.body.result.allowed).toBe(true);
});

test('billing quote: 1500 cards at the 1000 rate per piece; no row says so', async () => {
  mockRole = 'office user';
  mockTables.findOne.mockReturnValue(lean(saved));
  let res = await request(app).post('/quote').send({ itemUuid: 'art', values: { size: '8x10', gsm: '250' }, qty: 1500 });
  expect(res.status).toBe(200);
  expect(res.body.result).toMatchObject({ amount: 4950, rate: 3.3, days: 3, summary: '8 X 10 in · 250' });
  res = await request(app).post('/quote').send({ itemUuid: 'art', values: { size: '9 X 9', gsm: '250' }, qty: 1000 });
  expect(res.status).toBe(400);
  expect(res.body.noRow).toBe(true);
  // A non-admin cannot price with a table of their own making.
  res = await request(app).post('/quote').send({ itemUuid: 'art', table: { ...body, rows: [{ ...body.rows[0], rate: 1 }] }, values: { size: '8 X 10', gsm: '250' }, qty: 1000 });
  expect(res.body.result.amount).toBe(3300);
});

test('choices list values in asking order', async () => {
  mockTables.findOne.mockReturnValue(lean(saved));
  const res = await request(app).post('/choices').send({ itemUuid: 'art', values: {} });
  expect(res.body.result.options[0]).toMatchObject({ name: 'Size', values: ['8 X 10', '6 X 4'], unit: 'in' });
});

test('parse reads an Excel paste', async () => {
  const res = await request(app).post('/parse').send({ mode: 'pack', text: 'Size\tGSM\tQuantity\tRate\tDispatch Days\n6 X 4\t250\t1000\t600\t4\n8 X 10\t250\t1000\t2200\t3' });
  expect(res.status).toBe(200);
  expect(res.body.result.table.rows).toHaveLength(2);
  expect(res.body.result.report.options.map((o) => o.name)).toEqual(['Size', 'GSM']);
});

test('check reports problems without saving, admins only', async () => {
  let res = await request(app).post('/check').send({ ...body, rows: [{ values: { size: '8 X 10' }, qty: 1000, rate: 0 }] });
  expect(res.status).toBe(200);
  expect(res.body.result.errors.length).toBeGreaterThan(0);
  res = await request(app).post('/check').send(body);
  expect(res.body.result).toEqual({ errors: [], rowCount: 2 });
  expect(mockTables.create).not.toHaveBeenCalled();
  expect(mockTables.findOneAndUpdate).not.toHaveBeenCalled();
  mockRole = 'office user';
  res = await request(app).post('/check').send(body);
  expect(res.status).toBe(403);
});

describe('what a bill line can choose', () => {
  const cards = { ...wedding, weddingCardSubcategories: [{ code: 'BOX', label: 'Box Wedding Card' }], weddingCardVariants: [
    { brand: 'BOX', code: '001', originalPrice: 20, printingCharge: 150, packingCharge: 50, nameLabelCharge: 2 }, { brand: 'BOX', code: '002', originalPrice: 25, isDeleted: true }] };
  const lamination = { optionUuid: 'lam', name: 'Lamination', scope: 'all', selection: 'one', status: 'active',
    choices: [{ choiceUuid: 'l0', label: 'Without', isDefault: true }, { choiceUuid: 'l1', label: 'With', priceType: 'per_piece', amount: 2, production: { vendorUuid: 'v-secret', costAmount: 1 } }] };
  const noPrice = { ...lamination, optionUuid: 'acr', name: 'Acrylic', choices: [lamination.choices[0], { choiceUuid: 'a1', label: 'With', priceType: 'per_piece', amount: 0 }] };
  const theme = { designUuid: 'g', itemUuid: 'wed', cardRef: 'BOX:001', name: 'Ganesh', status: 'published', photos: [{ url: 'https://x/g.jpg' }], optionsOff: [] };
  beforeEach(() => {
    mockRole = 'office user';
    mockItems.find.mockReturnValue(lean([card, cards, ink]));
    mockItems.findOne.mockImplementation((q) => lean([card, ink].find((i) => i.Item_uuid === q.Item_uuid) || (q.Item_name ? cards : null)));
    mockTables.find.mockReturnValue(lean([saved]));
    mockTables.findOne.mockReturnValue(lean(saved));
    mockOptions.find.mockReturnValue(lean([lamination, noPrice]));
    mockDesigns.find.mockReturnValue(lean([theme, { ...theme, designUuid: 'other', cardRef: 'BOX:009' }]));
    mockDesigns.findOne.mockReturnValue(lean(theme));
    mockDesigns.aggregate.mockResolvedValue([{ _id: { item: 'wed', card: 'BOX:001' }, n: 1 }]);
  });

  test('the list offers items with something to choose and every card number by its bill name', async () => {
    const { result } = (await request(app).get('/billing')).body;
    expect(result.items).toEqual([{ itemUuid: 'art', name: 'Art Card', group: 'Printing', mode: 'pack', sizeUnit: 'in', designs: 0, addons: 1 }]);
    expect(result.cards).toEqual([{ itemUuid: 'wed', name: 'Box Wedding Card 001', group: 'Wedding Card', card: 'BOX:001', unit: 'Nos', designs: 1, addons: 1 }]);
  });

  test('one card: its designs, add-ons and services, never cost or vendor, and which add-ons still need a price', async () => {
    const res = await request(app).post('/setup').send({ card: 'BOX:001' });
    expect(res.body.result).toMatchObject({ designs: [{ designUuid: 'g', name: 'Ganesh', thumbnail: 'https://x/g.jpg' }], options: [{ optionUuid: 'lam' }], unpriced: ['Acrylic'], asksSize: false });
    expect(res.body.result.services.map((s) => [s.key, s.rate, s.isDefault])).toEqual([['design', 0, true], ['printing', 150, true], ['packing', 50, true], ['nameLabel', 2, false]]);
    expect(JSON.stringify(res.body)).not.toMatch(/v-secret|cost|originalPrice/i);
    expect((await request(app).post('/setup').send({ card: 'BOX:002' })).status).toBe(404);
  });

  test('a card with its design and add-on is priced; a price list with an add-on stays fixed for staff', async () => {
    let res = await request(app).post('/quote').send({ card: 'BOX:001', designUuid: 'g', services: ['printing'], addons: { lam: ['l1'] }, qty: 100 });
    // 22 x 100 + 150 + 2 x 100
    expect(res.body.result).toMatchObject({ amount: 2550, rate: 25.5, summary: 'Ganesh · Printing · Lamination: With', free: true, canChangeRate: false });
    res = await request(app).post('/quote').send({ itemUuid: 'art', values: { size: '8 X 10', gsm: '250' }, addons: { lam: ['l1'] }, qty: 1000 });
    expect(res.body.result).toMatchObject({ amount: 5300, free: false, canChangeRate: false });
    expect(JSON.stringify(res.body)).not.toContain('2100');
  });
});
