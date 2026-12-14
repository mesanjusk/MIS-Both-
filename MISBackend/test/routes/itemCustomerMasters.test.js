// End-to-end checks for the item and customer master screens after the BOM
// feature was removed: item create/list/update, item groups and sub-groups,
// rate categories, customers and customer groups, and order work rows.
require('../helpers/mongoSetup');

jest.mock('../../src/middleware/auth', () => ({
  requireAuth: (req, _res, next) => { req.user = { userName: 'Tester', userGroup: 'Admin' }; next(); },
}));

const express = require('express');
const request = require('supertest');
const Items = require('../../src/repositories/items');
const Order = require('../../src/repositories/order');
const { enrichOrderItemsAndBuildWorkRows } = require('../../src/routes/Order/_shared');

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/items', require('../../src/routes/Items'));
  a.use('/api/itemgroup', require('../../src/routes/Itemgroup'));
  a.use('/api/customers', require('../../src/routes/Customer'));
  a.use('/api/customergroup', require('../../src/routes/Customergroup'));
  // eslint-disable-next-line no-unused-vars
  a.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ success: false, message: err.message }));
  return a;
}

describe('item master without BOM', () => {
  test('addItem saves the item and silently drops a legacy bom payload', async () => {
    const res = await request(app()).post('/api/items/addItem').send({
      Item_name: 'Visiting Card', Item_group: 'Cards', itemType: 'finished_item',
      defaultSaleRate: 2, bom: [{ componentItemName: 'Paper', qty: 1 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.result.Item_uuid).toBeTruthy();
    const saved = await Items.findOne({ Item_name: 'Visiting Card' }).lean();
    expect(saved.defaultSaleRate).toBe(2);
    expect(saved).not.toHaveProperty('bom');
  });

  test('a name differing only in case or spaces counts as a duplicate, and name-check reports it', async () => {
    await request(app()).post('/api/items/addItem').send({ Item_name: 'Letter Pad', Item_group: 'Print' });
    const dup = await request(app()).post('/api/items/addItem').send({ Item_name: '  letter pad ', Item_group: 'Print' });
    expect(dup.status).toBe(409);
    expect(dup.body.item.Item_name).toBe('Letter Pad');

    const check = await request(app()).get('/api/items/name-check').query({ name: 'LETTER PAD' });
    expect(check.body).toMatchObject({ exists: true, item: { Item_name: 'Letter Pad', Item_group: 'Print' } });
    const free = await request(app()).get('/api/items/name-check').query({ name: 'Letter Pad (A4)' });
    expect(free.body.exists).toBe(false);

    const trimmed = await request(app()).post('/api/items/addItem').send({ Item_name: '  Envelope  ', Item_group: 'Print' });
    expect(trimmed.status).toBe(201);
    expect(trimmed.body.result.Item_name).toBe('Envelope');
  });

  test('duplicate item names are refused', async () => {
    await request(app()).post('/api/items/addItem').send({ Item_name: 'Flex', Item_group: 'Banners' });
    const res = await request(app()).post('/api/items/addItem').send({ Item_name: 'Flex', Item_group: 'Banners' });
    expect(res.status).toBe(409);
  });

  test('GetItemList lists items without bom or bomCount', async () => {
    await request(app()).post('/api/items/addItem').send({ Item_name: 'Sticker', Item_group: 'Labels' });
    const res = await request(app()).get('/api/items/GetItemList');
    expect(res.status).toBe(200);
    const row = res.body.result.find((i) => i.Item_name === 'Sticker');
    expect(row).toMatchObject({ Item_group: 'Labels', isUsed: false });
    expect(row).not.toHaveProperty('bom');
    expect(row).not.toHaveProperty('bomCount');
  });

  test('GetItemList pages results for load-on-scroll and searches on the server', async () => {
    for (const name of ['Banner A', 'Banner B', 'Banner C', 'Sticker X', 'Sticker Y']) {
      await request(app()).post('/api/items/addItem').send({ Item_name: name, Item_group: name.startsWith('Banner') ? 'Flex' : 'Labels' });
    }

    const first = await request(app()).get('/api/items/GetItemList').query({ page: 1, limit: 2 });
    expect(first.status).toBe(200);
    expect(first.body.result.map((i) => i.Item_name)).toEqual(['Banner A', 'Banner B']);
    expect(first.body).toMatchObject({ total: 5, page: 1, hasMore: true });

    const last = await request(app()).get('/api/items/GetItemList').query({ page: 3, limit: 2 });
    expect(last.body.result.map((i) => i.Item_name)).toEqual(['Sticker Y']);
    expect(last.body.hasMore).toBe(false);

    const search = await request(app()).get('/api/items/GetItemList').query({ page: 1, limit: 10, q: 'labels' });
    expect(search.body.result.map((i) => i.Item_name)).toEqual(['Sticker X', 'Sticker Y']);
    expect(search.body.total).toBe(2);

    const odd = await request(app()).get('/api/items/GetItemList').query({ page: 1, limit: 10, q: '(.*' });
    expect(odd.status).toBe(200);
    expect(odd.body.result).toEqual([]);

    const all = await request(app()).get('/api/items/GetItemList');
    expect(all.body.result).toHaveLength(5);
    expect(all.body).not.toHaveProperty('hasMore');
  });

  test('item update and fetch by id still work', async () => {
    const created = await request(app()).post('/api/items/addItem').send({ Item_name: 'Poster', Item_group: 'Print' });
    const id = created.body.result._id;
    const upd = await request(app()).put(`/api/items/update/${id}`).send({ Item_name: 'Poster A3', Item_group: 'Print', bom: [{ componentItemName: 'x' }] });
    expect(upd.status).toBe(200);
    const got = await request(app()).get(`/api/items/${id}`);
    expect(got.status).toBe(200);
    expect(got.body.result.Item_name).toBe('Poster A3');
    expect(got.body.result).not.toHaveProperty('bom');
  });

  test('editing name/group keeps preferred vendors and staff; sending them replaces them', async () => {
    const created = await request(app()).post('/api/items/addItem').send({
      Item_name: 'Letterhead', Item_group: 'Print',
      preferredVendorUuids: ['v-1'], preferredUserGroups: ['Designer'], preferredUserNames: ['Asha'],
    });
    const id = created.body.result._id;
    await Items.updateOne({ _id: id }, { preferredVendorUuids: ['v-1'], preferredUserGroups: ['Designer'], preferredUserNames: ['Asha'] });

    const upd = await request(app()).put(`/api/items/update/${id}`).send({ Item_name: 'Letterhead A4', Item_group: 'Print' });
    expect(upd.status).toBe(200);
    let saved = await Items.findById(id).lean();
    expect(saved.Item_name).toBe('Letterhead A4');
    expect(saved.preferredVendorUuids).toEqual(['v-1']);
    expect(saved.preferredUserGroups).toEqual(['Designer']);
    expect(saved.preferredUserNames).toEqual(['Asha']);

    await request(app()).put(`/api/items/update/${id}`).send({ preferredVendorUuids: [] , preferredUserNames: ['Ravi'] });
    saved = await Items.findById(id).lean();
    expect(saved.preferredVendorUuids).toEqual([]);
    expect(saved.preferredUserGroups).toEqual(['Designer']);
    expect(saved.preferredUserNames).toEqual(['Ravi']);
  });
});

describe('item groups, sub-groups and rate categories', () => {
  test('a sub-group can be created under a top-level group and both are listed', async () => {
    const parent = await request(app()).post('/api/itemgroup/addItemgroup').send({ Item_group: 'Printing', groupType: 'general' });
    expect([200, 201]).toContain(parent.status);
    const parentUuid = parent.body.result.Item_group_uuid;
    const child = await request(app()).post('/api/itemgroup/addItemgroup')
      .send({ Item_group: 'Offset', groupType: 'general', parentGroup_uuid: parentUuid });
    expect([200, 201]).toContain(child.status);
    expect(child.body.result.parentGroup).toBe('Printing');

    const list = await request(app()).get('/api/itemgroup/GetItemgroupList');
    expect(list.status).toBe(200);
    expect(list.body.result.map((g) => g.Item_group)).toEqual(expect.arrayContaining(['Printing', 'Offset']));
  });

  test('rate categories list, rename and delete without BOM counts', async () => {
    const created = await request(app()).post('/api/itemgroup/rate-categories').send({ name: 'Banners' });
    expect(created.status).toBe(201);
    const { uuid } = created.body.result;
    await request(app()).post('/api/items/addItem').send({ Item_name: 'Roll-up', Item_group: 'Banners' });

    const list = await request(app()).get('/api/itemgroup/rate-categories');
    expect(list.status).toBe(200);
    const row = list.body.result.find((c) => c.uuid === uuid);
    expect(row).toMatchObject({ name: 'Banners', itemCount: 1 });
    expect(row).not.toHaveProperty('bomCount');

    const renamed = await request(app()).put(`/api/itemgroup/rate-categories/${uuid}`).send({ name: 'Standees' });
    expect(renamed.status).toBe(200);
    expect((await Items.findOne({ Item_name: 'Roll-up' }).lean()).Item_group).toBe('Standees');

    const blocked = await request(app()).delete(`/api/itemgroup/rate-categories/${uuid}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).not.toMatch(/bills of materials/);

    await Items.deleteMany({ Item_group: 'Standees' });
    const removed = await request(app()).delete(`/api/itemgroup/rate-categories/${uuid}`);
    expect(removed.status).toBe(200);
  });
});

describe('customers and customer groups', () => {
  test('customer group can be added and listed; duplicates refused', async () => {
    const add = await request(app()).post('/api/customergroup/addCustomergroup').send({ Customer_group: 'Retail' });
    expect(add.status).toBe(201);
    const dup = await request(app()).post('/api/customergroup/addCustomergroup').send({ Customer_group: 'Retail' });
    expect(dup.status).toBe(409);
    const list = await request(app()).get('/api/customergroup/GetCustomergroupList');
    expect(list.status).toBe(200);
    expect(list.body.result.map((g) => g.Customer_group)).toContain('Retail');
  });

  test('customer can be added, listed and updated', async () => {
    const add = await request(app()).post('/api/customers/addCustomer')
      .send({ Customer_name: 'Asha Prints', Mobile_number: '9000000001', Customer_group: 'Retail' });
    expect([200, 201]).toContain(add.status);
    const list = await request(app()).get('/api/customers/GetCustomersList');
    expect(list.status).toBe(200);
    const row = list.body.result.find((c) => c.Customer_name === 'Asha Prints');
    expect(row).toBeTruthy();

    const upd = await request(app()).put(`/api/customers/update/${row._id}`)
      .send({ Customer_name: 'Asha Prints', Customer_group: 'Wholesale' });
    expect(upd.status).toBe(200);
    const fetched = await request(app()).get(`/api/customers/${row._id}`);
    expect(fetched.status).toBe(200);
  });
});

describe('order work rows without BOM', () => {
  test('finished items no longer expand into component rows; raw material and service lines still do', async () => {
    await Items.create([
      { Item_uuid: 'fin', Item_name: 'Wedding Card', Item_group: 'Cards', itemType: 'finished_item', defaultSaleRate: 25 },
      { Item_uuid: 'raw', Item_name: 'Art Paper', Item_group: 'Paper', itemType: 'raw_material', defaultPurchaseRate: 3, unit: 'Sheet' },
      { Item_uuid: 'svc', Item_name: 'Lamination', Item_group: 'Services', itemType: 'service' },
    ]);
    const { enrichedItems: items, workRows } = await enrichOrderItemsAndBuildWorkRows([
      { lineId: 'l1', Item: 'Wedding Card', Quantity: 100 },
      { lineId: 'l2', Item: 'Art Paper', Quantity: 50 },
      { lineId: 'l3', Item: 'Lamination', Quantity: 1 },
    ]);
    expect(items[0]).toMatchObject({ Item_uuid: 'fin', Rate: 25, Amount: 2500 });
    expect(workRows.map((r) => [r.sourceLineId, r.type])).toEqual([['l2', 'raw_material'], ['l3', 'service']]);
    expect(workRows[0]).toMatchObject({ itemName: 'Art Paper', unit: 'Sheet', requiredQty: 50, estimatedCost: 3 });
    for (const row of workRows) expect(row).not.toHaveProperty('sourceBomComponentId');
  });

  test('an order with work rows saves against the schema', async () => {
    const order = await Order.create({
      Order_uuid: 'o1', Order_Number: 1, Customer_uuid: 'c1',
      workRows: [{ type: 'service', itemName: 'Lamination', requiredQty: 1 }],
    });
    expect(order.workRows[0].itemName).toBe('Lamination');
  });
});
