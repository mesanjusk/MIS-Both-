// Add-on options routes and pricing. Models are mocked (no mongod in CI sandboxes).
const express = require('express');
const request = require('supertest');

jest.mock('../../src/middleware/auth', () => ({
  requireAuth: (req, _res, next) => { req.user = { userName: 'Tester', userGroup: 'admin' }; next(); },
}));
jest.mock('../../src/middleware/authorize', () => ({ requireAdmin: (_req, _res, next) => next() }));

const lean = (v) => ({ lean: async () => v, select() { return this; }, sort() { return this; } });
const mockItems = { find: jest.fn(), findOne: jest.fn(), updateOne: jest.fn() };
const mockGroups = { find: jest.fn() };
const mockCards = { findOne: jest.fn(), updateOne: jest.fn() };
const mockOptions = { find: jest.fn(), findOne: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn(), createIndexes: jest.fn(async () => {}) };
jest.mock('../../src/repositories/items', () => mockItems);
jest.mock('../../src/repositories/itemgroup', () => mockGroups);
jest.mock('../../src/repositories/rateCard', () => mockCards);
jest.mock('../../src/repositories/itemOption', () => mockOptions);
const mockVendors = { find: jest.fn() };
jest.mock('../../src/repositories/vendorMaster', () => mockVendors);

const router = require('../../src/routes/ItemOptions');
const { optionsForItem, priceOptions } = require('../../src/utils/optionPricing');
const app = express();
app.use(express.json());
app.use(router);

const items = [
  { Item_uuid: 'vc', Item_name: 'Visiting Card', Item_group: 'Visiting Cards', itemType: 'finished_item' },
  { Item_uuid: 'flex', Item_name: 'Flex Banner', Item_group: 'Flex', itemType: 'finished_item' },
  { Item_uuid: 'wed', Item_name: 'Wedding Card', Item_group: 'Wedding Card', itemType: 'finished_item' },
  { Item_uuid: 'ink', Item_name: 'Ink', Item_group: 'Raw', itemType: 'finished_item' },
];
const sides = { optionUuid: 'o-sides', name: 'Printing sides', scope: 'group', groupNames: ['visiting cards'], selection: 'one', required: true, status: 'active',
  choices: [{ choiceUuid: 'c-1', label: 'Single side', priceType: 'none', isDefault: true }, { choiceUuid: 'c-2', label: 'Both sides', priceType: 'per_piece', amount: 0.5 }] };
const frame = { optionUuid: 'o-frame', name: 'Frame', scope: 'item', itemUuids: ['flex'], selection: 'one', status: 'active',
  choices: [{ choiceUuid: 'f-1', label: 'Wooden frame', priceType: 'per_running_ft', amount: 20 }] };
const install = { optionUuid: 'o-inst', name: 'Installation', scope: 'all', excludeItemUuids: ['vc'], selection: 'many', status: 'active',
  choices: [{ choiceUuid: 'i-1', label: 'Fixing at site', priceType: 'flat', amount: 300 }, { choiceUuid: 'i-2', label: 'Lamination', priceType: 'per_sqft', amount: 8 }] };

beforeEach(() => {
  jest.clearAllMocks();
  mockItems.find.mockReturnValue(lean(items));
  mockGroups.find.mockReturnValue(lean([{ Item_group: 'Raw', groupType: 'raw_materials' }]));
  mockVendors.find.mockReturnValue(lean([{ Vendor_uuid: 'v1', Vendor_name: 'Ravi Lamination', Vendor_type: 'jobwork' }]));
  mockOptions.create.mockImplementation(async (v) => ({ ...v, toObject: () => v }));
});

describe('pricing', () => {
  test('visiting card: both sides adds per piece, single side is the default', () => {
    const opts = optionsForItem([sides, frame, install], items[0]);
    expect(opts.map((o) => o.optionUuid)).toEqual(['o-sides']);
    expect(priceOptions(opts, {}, { qty: 500 }).total).toBe(0);
    const both = priceOptions(opts, { 'o-sides': 'c-2' }, { qty: 500 });
    expect(both.total).toBe(250);
    expect(both.lines[0].label).toBe('Printing sides: Both sides');
  });

  test('flex 6 x 3 ft: frame by running foot, installation flat, lamination by sq ft', () => {
    const opts = optionsForItem([sides, frame, install], items[1], { sizePriced: true });
    const r = priceOptions(opts, { 'o-frame': 'f-1', 'o-inst': ['i-1', 'i-2'] }, { qty: 2, sqftPerPiece: 18, perimeterFtPerPiece: 18 });
    expect(r.lines.map((l) => l.total)).toEqual([720, 300, 288]);
    expect(r.total).toBe(1308);
  });

  test('size-priced choices are hidden on products not sold by size', () => {
    const opts = optionsForItem([install], items[1]);
    expect(opts[0].choices.map((c) => c.choiceUuid)).toEqual(['i-1']);
  });

  test('bad picks are refused', () => {
    const opts = optionsForItem([sides], items[0]);
    expect(priceOptions(opts, { 'o-sides': ['c-1', 'c-2'] }, { qty: 1 }).error).toMatch(/only one/);
    expect(priceOptions(opts, { nope: 'x' }, { qty: 1 }).error).toBeTruthy();
    expect(priceOptions(opts, { 'o-sides': 'zzz' }, { qty: 1 }).error).toBeTruthy();
  });
});

describe('routes', () => {
  test('scopes list sellable products and groups only, never wedding cards or raw groups', async () => {
    const res = await request(app).get('/scopes');
    expect(res.body.result.products.map((p) => p.itemUuid)).toEqual(['vc', 'flex']);
    expect(res.body.result.groups).toEqual(['Flex', 'Visiting Cards']);
  });

  test('create checks the form and drops unknown products', async () => {
    let res = await request(app).post('/').send({ name: '', choices: [] });
    expect(res.status).toBe(400);
    res = await request(app).post('/').send({ name: 'Frame', scope: 'item', itemUuids: ['flex', 'ghost', 'wed'],
      choices: [{ label: 'Wooden', priceType: 'per_running_ft', amount: '20',
        production: { executionMode: 'vendor', vendorUuid: 'v1', serviceItemUuid: 'ghost-service', costType: 'per_running_ft', costAmount: '12' } }] });
    expect(res.status).toBe(201);
    const saved = mockOptions.create.mock.calls[0][0];
    expect(saved.itemUuids).toEqual(['flex']);
    expect(saved.choices[0]).toMatchObject({ label: 'Wooden', priceType: 'per_running_ft', amount: 20,
      production: { executionMode: 'vendor', vendorUuid: 'v1', serviceItemUuid: '', costType: 'per_running_ft', costAmount: 12 } });
    expect(mockItems.updateOne).not.toHaveBeenCalled();
    expect(mockCards.updateOne).not.toHaveBeenCalled();
  });

  test('save keeps removed choices switched off and checks the revision', async () => {
    mockOptions.findOne.mockReturnValue(lean({ _id: 'x', ...sides, revision: 2 }));
    let res = await request(app).put('/o-sides').send({ ...sides, expectedRevision: 1 });
    expect(res.status).toBe(409);
    mockOptions.findOneAndUpdate.mockReturnValue(lean({ ...sides, revision: 3 }));
    res = await request(app).put('/o-sides').send({ ...sides, choices: [sides.choices[0]], expectedRevision: 2 });
    expect(res.status).toBe(200);
    const set = mockOptions.findOneAndUpdate.mock.calls[0][1].$set;
    expect(set.choices.find((c) => c.choiceUuid === 'c-2')).toMatchObject({ active: false });
  });

  test('wedding cards get no options', async () => {
    mockItems.findOne.mockReturnValue(lean(items[2]));
    const res = await request(app).get('/for-item/wed');
    expect(res.body.result.options).toEqual([]);
  });
});
