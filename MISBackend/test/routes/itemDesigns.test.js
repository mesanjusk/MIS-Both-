// Designs screen routes. Models are mocked (no mongod in CI sandboxes).
const express = require('express');
const request = require('supertest');

jest.mock('../../src/middleware/auth', () => ({
  requireAuth: (req, _res, next) => { req.user = { userName: 'Tester', userGroup: 'admin' }; next(); },
}));
jest.mock('../../src/middleware/authorize', () => ({ requireAdmin: (_req, _res, next) => next() }));

const lean = (v) => ({ lean: async () => v, select() { return this; }, sort() { return this; } });
const mockItems = { findOne: jest.fn(), find: jest.fn(), updateOne: jest.fn(), create: jest.fn() };
const mockDesigns = { find: jest.fn(), findOne: jest.fn(), exists: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn(), aggregate: jest.fn(), createIndexes: jest.fn(async () => {}) };
jest.mock('../../src/repositories/items', () => mockItems);
jest.mock('../../src/repositories/itemDesign', () => mockDesigns);

const router = require('../../src/routes/ItemDesigns');
const app = express();
app.use(express.json());
app.use(router);

const wedding = {
  Item_uuid: 'w1', Item_name: 'Wedding Card', itemType: 'finished_item',
  weddingCardSubcategories: [{ code: 'M', label: 'SK (M)' }],
  weddingCardVariants: [
    { brand: 'M', code: '1234', originalPrice: 12, images: [] },
    { brand: 'M', code: '1235', originalPrice: 15, images: [{ url: 'https://res.cloudinary.com/x/a.jpg' }] },
    { brand: 'M', code: '9999', originalPrice: 9, isDeleted: true },
  ],
};
const vc = { Item_uuid: 'vc1', Item_name: 'Visiting Card 300gsm', itemType: 'finished_item' };
const photo = { url: 'https://res.cloudinary.com/x/p.jpg', publicId: 'p' };

beforeEach(() => {
  jest.clearAllMocks();
  mockDesigns.exists.mockResolvedValue(null);
  mockDesigns.create.mockImplementation(async (v) => ({ ...v, toObject: () => v }));
  mockItems.findOne.mockImplementation((q) => lean(q.Item_uuid === 'w1' || String(q.Item_name).includes('wedding') ? wedding : q.Item_uuid === 'vc1' ? vc : null));
});

test('wedding card list shows every live card, never prices, and flags cards needing photos', async () => {
  mockDesigns.find.mockReturnValue(lean([{ designUuid: 'd1', itemUuid: 'w1', weddingBrand: 'M', weddingCode: '1234', photos: [photo], templates: [], status: 'published' }]));
  const res = await request(app).get('/?itemUuid=w1');
  expect(res.status).toBe(200);
  const rows = res.body.result.designs;
  expect(rows.map((r) => r.weddingCode)).toEqual(['1234', '1235']);
  expect(rows[0]).toMatchObject({ designUuid: 'd1', name: 'SK (M) 1234', photos: 1, needsPhotos: false });
  expect(rows[1]).toMatchObject({ designUuid: '', cardPhotos: 1, needsPhotos: false });
  expect(JSON.stringify(res.body)).not.toMatch(/originalPrice|markup/);
  expect(mockItems.updateOne).not.toHaveBeenCalled();
});

test('a new design on a normal product needs a name and creates no item', async () => {
  let res = await request(app).post('/').send({ itemUuid: 'vc1', name: '' });
  expect(res.status).toBe(400);
  res = await request(app).post('/').send({ itemUuid: 'vc1', name: 'Doctor Blue 12', photos: [photo], status: 'published',
    templates: [{ name: 'Front', side: 'front', background: photo, fields: [{ label: 'Doctor name' }, { label: 'Doctor name' }] }] });
  expect(res.status).toBe(201);
  const saved = mockDesigns.create.mock.calls[0][0];
  expect(saved).toMatchObject({ itemUuid: 'vc1', name: 'Doctor Blue 12', status: 'published', revision: 1 });
  expect(saved.templates[0].fields.map((f) => f.key)).toEqual(['doctor_name', 'doctor_name_2']);
  expect(mockItems.create).not.toHaveBeenCalled();
  expect(mockItems.updateOne).not.toHaveBeenCalled();
});

test('publishing without any photo is refused', async () => {
  const res = await request(app).post('/').send({ itemUuid: 'vc1', name: 'Plain', status: 'published' });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/photo/);
});

test('a wedding design must point at an existing card and takes its name from the card', async () => {
  let res = await request(app).post('/').send({ itemUuid: 'w1', weddingBrand: 'M', weddingCode: '9999' });
  expect(res.status).toBe(404);
  res = await request(app).post('/').send({ itemUuid: 'w1', weddingBrand: 'm', weddingCode: '1235', name: 'ignored', status: 'published' });
  expect(res.status).toBe(201);
  expect(mockDesigns.create.mock.calls[0][0]).toMatchObject({ weddingBrand: 'M', weddingCode: '1235', name: 'SK (M) 1235', code: '1235' });
});

test('save checks the revision and keeps stored print files', async () => {
  const existing = { _id: 'x', designUuid: 'd1', itemUuid: 'vc1', name: 'A', revision: 3,
    originals: [{ publicId: 'orig/1', url: '', name: 'a.pdf', format: 'pdf' }] };
  mockDesigns.findOne.mockReturnValue(lean(existing));
  let res = await request(app).put('/d1').send({ name: 'A', expectedRevision: 2 });
  expect(res.status).toBe(409);
  mockDesigns.findOneAndUpdate.mockReturnValue(lean({ ...existing, revision: 4 }));
  res = await request(app).put('/d1').send({ name: 'A', expectedRevision: 3, originals: [{ publicId: 'orig/1', name: 'renamed.pdf', format: 'evil' }] });
  expect(res.status).toBe(200);
  const update = mockDesigns.findOneAndUpdate.mock.calls[0];
  expect(update[0]).toEqual({ _id: 'x', revision: 3 });
  expect(update[1].$set.originals).toEqual([{ publicId: 'orig/1', url: '', name: 'renamed.pdf', format: 'pdf' }]);
  expect(res.body.result.originals[0]).not.toHaveProperty('url');
});

test('products list puts the Wedding Card first with its card count', async () => {
  mockItems.find.mockReturnValue(lean([wedding, vc, { Item_uuid: 'raw', Item_name: 'Paper', itemType: 'raw_material' }]));
  mockDesigns.aggregate.mockResolvedValue([{ _id: 'vc1', designs: 2 }]);
  mockDesigns.find.mockReturnValue(lean([]));
  const res = await request(app).get('/products');
  expect(res.status).toBe(200);
  expect(res.body.result.map((r) => r.itemUuid)).toEqual(['w1', 'vc1']);
  expect(res.body.result[0]).toMatchObject({ wedding: true, cards: 2, designs: 0, needPhotos: 1 });
  expect(res.body.result[1]).toMatchObject({ designs: 2 });
});

describe('design files use the sanjusk.in Cloudinary account', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  const upload = (purpose) => request(app).post('/uploads?purpose=' + purpose).attach('file', Buffer.from('x'), { filename: 'a.jpg', contentType: 'image/jpeg' });

  test('uploads are refused clearly when no account is set up', async () => {
    delete process.env.DESIGN_CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_CLOUD_NAME;
    const res = await upload('photo');
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/sanjusk\.in Cloudinary/);
  });

  test('without the sanjusk.in keys, photos use the MIS account and private print files wait', async () => {
    delete process.env.DESIGN_CLOUDINARY_CLOUD_NAME;
    Object.assign(process.env, { CLOUDINARY_CLOUD_NAME: 'miscloud', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' });
    const { uploader } = require('cloudinary').v2;
    const stream = jest.spyOn(uploader, 'upload_stream').mockImplementation((options, done) => ({
      end: () => done(null, { secure_url: `https://res.cloudinary.com/${options.cloud_name}/image/upload/a.jpg`, public_id: 'a', format: 'jpg' }),
    }));
    const res = await upload('photo');
    expect(res.status).toBe(201);
    expect(res.body.result.url).toContain('/miscloud/');
    expect((await upload('original')).status).toBe(503);
    expect(stream).toHaveBeenCalledTimes(1);
    stream.mockRestore();
  });

  test('print file links are signed for that account and expire', async () => {
    Object.assign(process.env, { DESIGN_CLOUDINARY_CLOUD_NAME: 'sitecloud', DESIGN_CLOUDINARY_API_KEY: 'k', DESIGN_CLOUDINARY_API_SECRET: 's' });
    mockDesigns.findOne.mockReturnValue(lean({ originals: [{ publicId: 'sanjusk/designs/originals/a', format: 'pdf', name: 'a.pdf' }] }));
    const res = await request(app).get('/d1/originals/0/link');
    expect(res.status).toBe(200);
    const url = new URL(res.body.result.url);
    expect(url.pathname).toContain('/sitecloud/image/download');
    expect(url.searchParams.get('type')).toBe('authenticated');
    expect(Number(url.searchParams.get('expires_at'))).toBeGreaterThan(Date.now() / 1000);
    expect(url.searchParams.get('signature')).toBeTruthy();
  });
});

test('designs can be put in order, but only when the list is complete and current', async () => {
  mockDesigns.countDocuments = jest.fn().mockResolvedValue(2);
  mockDesigns.bulkWrite = jest.fn().mockResolvedValue({});
  let res = await request(app).put('/order').send({ itemUuid: 'vc1', order: ['d2', 'd1', 'd2'] });
  expect(res.status).toBe(200);
  expect(mockDesigns.countDocuments).toHaveBeenCalledWith({ itemUuid: 'vc1', cardRef: { $in: ['', null] }, designUuid: { $in: ['d2', 'd1'] } });
  expect(mockDesigns.bulkWrite.mock.calls[0][0].map((o) => [o.updateOne.filter.designUuid, o.updateOne.update])).toEqual([['d2', { $set: { sortOrder: 0 } }], ['d1', { $set: { sortOrder: 1 } }]]);
  res = await request(app).put('/order').send({ itemUuid: 'vc1', order: ['d1'] });
  expect(res.status).toBe(409);
  expect((await request(app).put('/order').send({ itemUuid: 'vc1' })).status).toBe(400);
  expect(mockDesigns.bulkWrite).toHaveBeenCalledTimes(1);
  await request(app).put('/order').send({ itemUuid: 'w1', card: 'M:1235', order: ['d2', 'd1'] });
  expect(mockDesigns.countDocuments).toHaveBeenLastCalledWith({ itemUuid: 'w1', cardRef: 'M:1235', designUuid: { $in: ['d2', 'd1'] } });
});

describe('many designs for one wedding card number', () => {
  const theme = (id, name, more = {}) => ({ designUuid: id, itemUuid: 'w1', cardRef: 'M:1235', weddingBrand: '', weddingCode: '', name, photos: [photo], templates: [], status: 'published', ...more });

  test('the card opens like a product: its designs, and the photos it already has', async () => {
    const own = { designUuid: 'own', itemUuid: 'w1', weddingBrand: 'M', weddingCode: '1235', photos: [photo], templates: [], status: 'published' };
    mockDesigns.find.mockReturnValue(lean([own, theme('t1', 'Ganesh'), theme('t2', 'Peacock', { status: 'draft' }), theme('t3', 'Other card', { cardRef: 'M:1234' })]));
    let res = await request(app).get('/?itemUuid=w1&card=M:1235');
    expect(res.body.result.item).toEqual({ itemUuid: 'w1', title: 'Wedding Card SK (M) 1235', wedding: false, cardRef: 'M:1235', cardStatus: 'published' });
    expect(res.body.result.designs.map((d) => d.name)).toEqual(['Ganesh', 'Peacock']);
    expect(res.body.result.photos.map((p) => p.url)).toEqual(['https://res.cloudinary.com/x/a.jpg', photo.url]);
    res = await request(app).get('/?itemUuid=w1');
    expect(res.body.result.designs.map((r) => [r.cardRef, r.designs, r.liveDesigns])).toEqual([['M:1234', 1, 1], ['M:1235', 2, 1]]);
    expect((await request(app).get('/?itemUuid=w1&card=M:9999')).status).toBe(404);
  });

  test('a design keeps its own name and never takes the place of the card\'s own record', async () => {
    let res = await request(app).post('/').send({ itemUuid: 'w1', cardRef: 'm:1235', name: 'Ganesh Red', photos: [photo], status: 'published', optionsOff: ['3f0c9f0e-2f7a-4b57-9d0a-0b7d3f7f0a11', 'x'] });
    expect(res.status).toBe(201);
    const saved = mockDesigns.create.mock.calls[0][0];
    expect(saved).toMatchObject({ cardRef: 'M:1235', name: 'Ganesh Red', optionsOff: ['3f0c9f0e-2f7a-4b57-9d0a-0b7d3f7f0a11'] });
    expect(saved.weddingCode).toBeUndefined();
    expect(mockDesigns.exists).toHaveBeenCalledWith(expect.objectContaining({ itemUuid: 'w1', cardRef: 'M:1235' }));
    mockDesigns.exists.mockResolvedValue({ _id: 'x' });
    res = await request(app).post('/').send({ itemUuid: 'w1', cardRef: 'M:1235', name: 'Ganesh Red', photos: [photo] });
    expect([res.status, res.body.message]).toEqual([409, 'Wedding Card SK (M) 1235 already has a design named "Ganesh Red".']);
    res = await request(app).post('/').send({ itemUuid: 'w1', cardRef: 'M:9999', name: 'x', photos: [photo] });
    expect(res.status).toBe(404);
  });
});
