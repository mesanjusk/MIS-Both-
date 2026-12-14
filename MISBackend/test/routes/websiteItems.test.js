// Website item screen routes. Models are mocked (no mongod in CI sandboxes).
const express = require('express');
const request = require('supertest');

jest.mock('../../src/middleware/auth', () => ({
  requireAuth: (req, _res, next) => { req.user = { userName: 'Tester', userGroup: 'admin' }; next(); },
}));
jest.mock('../../src/middleware/authorize', () => ({ requireAdmin: (_req, _res, next) => next() }));

const lean = (v) => ({ lean: async () => v, select() { return this; }, sort() { return this; } });
const mockItems = { exists: jest.fn(), create: jest.fn(), findOne: jest.fn(), updateOne: jest.fn(), deleteOne: jest.fn(), find: jest.fn(), distinct: jest.fn() };
const mockGroups = { find: jest.fn() };
const mockCards = { exists: jest.fn(), create: jest.fn(), findOne: jest.fn(), updateOne: jest.fn(), deleteOne: jest.fn(), find: jest.fn() };
const mockProfiles = { exists: jest.fn(), create: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn(), find: jest.fn() };
jest.mock('../../src/repositories/items', () => mockItems);
jest.mock('../../src/repositories/itemgroup', () => mockGroups);
jest.mock('../../src/repositories/rateCard', () => mockCards);
jest.mock('../../src/repositories/itemWebProfile', () => mockProfiles);
jest.mock('../../src/repositories/order', () => ({ exists: jest.fn(async () => null) }));
jest.mock('../../src/repositories/transaction', () => ({ collection: { findOne: jest.fn(async () => null) } }));

const router = require('../../src/routes/WebsiteItems');
const app = express();
app.use(express.json());
app.use(router);

const groups = [
  { Item_group_uuid: 'g-print', Item_group: 'Printing', groupType: 'finished_goods' },
  { Item_group_uuid: 'g-vc', Item_group: 'Visiting Cards', parentGroup_uuid: 'g-print', groupType: 'finished_goods' },
  { Item_group_uuid: 'g-raw', Item_group: 'Paper', groupType: 'raw_materials' },
];
const doc = (v) => ({ ...v, toObject: () => v });

beforeEach(() => {
  jest.clearAllMocks();
  mockGroups.find.mockReturnValue(lean(groups));
  mockItems.exists.mockResolvedValue(null);
  mockCards.exists.mockResolvedValue(null);
  mockProfiles.exists.mockResolvedValue(null);
  mockItems.create.mockImplementation(async (v) => doc({ _id: 'i1', ...v }));
  mockCards.create.mockImplementation(async (v) => doc({ _id: 'c1', ...v }));
  mockProfiles.create.mockImplementation(async (v) => doc({ _id: 'p1', ...v }));
  mockItems.deleteOne.mockResolvedValue({});
  mockCards.deleteOne.mockResolvedValue({});
});

const form = (basic = {}) => ({
  basic: { title: 'Glossy Visiting Card', category: 'g-print', subcategory: 'g-vc', price: '', quantityPricing: [
    { minQty: '100', maxQty: '499', price: '2' }, { minQty: '500', maxQty: '', price: '1.5' }], ...basic },
  displayMedia: { items: [] }, templateMedia: [], design: {}, production: {}, seo: {}, status: 'draft',
});

test('options lists sellable categories and subcategories only', async () => {
  mockItems.distinct.mockResolvedValue(['Nos', 'Sqft']);
  const res = await request(app).get('/options');
  expect(res.status).toBe(200);
  expect(res.body.result.categories).toEqual([{ _id: 'g-print', name: 'Printing' }]);
  expect(res.body.result.subcategories).toEqual([{ _id: 'g-vc', name: 'Visiting Cards', categoryId: 'g-print' }]);
});

test('create makes a new Item, a slab RateCard and website details', async () => {
  const res = await request(app).post('/').send(form());
  expect(res.status).toBe(201);
  const item = mockItems.create.mock.calls[0][0];
  expect(item).toMatchObject({ Item_name: 'Glossy Visiting Card', Item_group: 'Visiting Cards', itemType: 'finished_item', defaultSaleRate: 1.5 });
  const card = mockCards.create.mock.calls[0][0];
  expect(card).toMatchObject({ itemName: 'Glossy Visiting Card', itemUuid: item.Item_uuid, pricingType: 'slab', itemGroupUuid: 'g-vc' });
  const profile = mockProfiles.create.mock.calls[0][0];
  expect(profile).toMatchObject({ itemUuid: item.Item_uuid, createdWithForm: true, rateCardUuid: card.rateCard_uuid, status: 'draft' });
  expect(res.body.result.basic.category).toBe('g-print');
  expect(res.body.result.basic.subcategory).toBe('g-vc');
});

test('create refuses a duplicate item name and writes nothing', async () => {
  mockItems.exists.mockResolvedValue({ _id: 'x' });
  const res = await request(app).post('/').send(form());
  expect(res.status).toBe(409);
  expect(mockItems.create).not.toHaveBeenCalled();
});

test('create refuses raw-material groups', async () => {
  const res = await request(app).post('/').send(form({ category: 'g-raw', subcategory: '' }));
  expect(res.status).toBe(400);
  expect(mockItems.create).not.toHaveBeenCalled();
});

test('a failed create undoes only the records it made', async () => {
  mockProfiles.create.mockRejectedValue(new Error('boom'));
  const res = await request(app).post('/').send(form());
  expect(res.status).toBe(500);
  expect(mockCards.deleteOne).toHaveBeenCalledWith({ _id: 'c1' });
  expect(mockItems.deleteOne).toHaveBeenCalledWith({ _id: 'i1' });
});

test('saving an existing MIS item never changes its name, group or price', async () => {
  const existing = { _id: 'old', Item_uuid: 'u-old', Item_name: 'Flex Banner', Item_group: 'Printing', unit: 'Sqft' };
  mockItems.findOne.mockReturnValue(lean(existing));
  mockProfiles.findOne.mockReturnValue(lean(null));
  mockCards.findOne.mockReturnValue(lean(null));
  const res = await request(app).put('/u-old').send({ ...form({ title: 'Renamed!', price: '99' }), status: 'published',
    basic: { ...form().basic, title: 'Renamed!', description: 'Big banners' } });
  expect(res.status).toBe(200);
  expect(mockItems.updateOne).not.toHaveBeenCalled();
  expect(mockCards.create).not.toHaveBeenCalled();
  expect(mockCards.updateOne).not.toHaveBeenCalled();
  expect(mockProfiles.create.mock.calls[0][0]).toMatchObject({ itemUuid: 'u-old', createdWithForm: false, description: 'Big banners' });
});

test('stale edits are refused', async () => {
  mockItems.findOne.mockReturnValue(lean({ _id: 'i1', Item_uuid: 'u1', Item_name: 'A', Item_group: 'Printing' }));
  mockProfiles.findOne.mockReturnValue(lean({ _id: 'p1', itemUuid: 'u1', revision: 3, createdWithForm: true }));
  const res = await request(app).put('/u1').send({ ...form(), expectedRevision: 2 });
  expect(res.status).toBe(409);
  expect(mockItems.updateOne).not.toHaveBeenCalled();
});

test('wedding card parent is not editable here', async () => {
  mockItems.findOne.mockReturnValue(lean({ _id: 'w', Item_uuid: 'w', Item_name: 'Wedding Card', weddingCardVariants: [{}] }));
  expect((await request(app).get('/w')).status).toBe(409);
  expect((await request(app).put('/w').send(form())).status).toBe(409);
});

describe('image uploads', () => {
  const mockUploadStream = jest.fn();
  beforeAll(() => {
    jest.doMock('../../src/utils/cloudinary', () => ({ uploader: { upload_stream: mockUploadStream } }));
  });
  const failWith = (message) => mockUploadStream.mockImplementation((_opts, cb) => ({ end: () => cb(Object.assign(new Error(message), { http_code: 401 })) }));
  const png = Buffer.from('89504e470d0a1a0a', 'hex');

  test('a disabled Cloudinary account gives a clear 503, not a retry message', async () => {
    failWith('cloud_name is disabled');
    const res = await request(app).post('/uploads?purpose=display').attach('file', png, { filename: 'a.png', contentType: 'image/png' });
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/Cloudinary/);
  });

  test('other upload errors stay a 502', async () => {
    failWith('socket hang up');
    const res = await request(app).post('/uploads?purpose=display').attach('file', png, { filename: 'a.png', contentType: 'image/png' });
    expect(res.status).toBe(502);
  });

  test('a successful upload returns the image url', async () => {
    mockUploadStream.mockImplementation((_opts, cb) => ({ end: () => cb(null, { secure_url: 'https://x/a.png', public_id: 'p1', format: 'png' }) }));
    const res = await request(app).post('/uploads?purpose=display').attach('file', png, { filename: 'a.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    expect(res.body.result).toMatchObject({ url: 'https://x/a.png', publicId: 'p1' });
  });
});
