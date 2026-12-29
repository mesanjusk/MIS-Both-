// Orders placed on sanjusk.in become normal MIS orders, once.
require('../helpers/mongoSetup');
const mongoose = require('mongoose');
const Orders = require('../../src/repositories/order');
const Customers = require('../../src/repositories/customer');
const Items = require('../../src/repositories/items');
const ItemDesign = require('../../src/repositories/itemDesign');
const ItemOption = require('../../src/repositories/itemOption');
const { importNew, importOne, syncLinked } = require('../../src/services/websiteOrderService');

const CARD = '00000000-0000-4000-8000-000000000199', VC = '00000000-0000-4000-8000-000000000110';
const cart = () => mongoose.connection.db.collection('web_cart_orders');
const line = (o) => ({ cartItemUuid: 'x', images: ['https://res.cloudinary.com/x/image/upload/a.jpg'], addons: [], photos: [], print: null, ...o });
const webOrder = (o = {}) => ({
  orderUuid: '11111111-1111-4111-8111-111111111111', orderNumber: 'SK-261229-AAAA', stage: 'new', journey: 'enquiry', status: 'confirmed',
  customer: { name: 'Ravi Patil', mobile: '9000044444' }, guestKey: 'secret-browser-key', idempotencyKey: 'secret', notes: 'Call after 6', estimate: 11900,
  createdAt: new Date(), updatedAt: new Date(), delivery: { method: 'pickup' }, ...o,
});

beforeEach(async () => {
  await cart().deleteMany({});
  await Orders.init();
  await Items.collection.insertMany([
    { Item_uuid: CARD, Item_name: 'Wedding Card', Item_group: 'Wedding Card', itemType: 'finished_item', weddingCardSubcategories: [{ code: 'BOX', label: 'Box Wedding Card' }],
      weddingCardVariants: [{ brand: 'BOX', code: '001', originalPrice: 40, markupPercent: 10, discountPercent: 0, printingCharge: 350, packingCharge: 100, designCharge: 500, nameLabelCharge: 2 }] },
    { Item_uuid: VC, Item_name: 'Visiting Card', Item_group: 'Cards', itemType: 'finished_item' },
  ]);
  await ItemDesign.collection.insertMany([
    { designUuid: 'd-ganesh', itemUuid: CARD, cardRef: 'BOX:001', name: 'Ganesh', code: '', status: 'published', photos: [], optionsOff: [] },
    { designUuid: 'd-gold', itemUuid: VC, cardRef: '', name: 'Royal Gold', code: 'VC-2', status: 'published', photos: [], optionsOff: [] },
  ]);
  await ItemOption.collection.insertOne({ optionUuid: 'o-doori', name: 'Doori', status: 'active', scope: 'all', selection: 'one', required: false, groupNames: [], itemUuids: [], excludeItemUuids: [],
    choices: [{ choiceUuid: 'no', label: 'Without', priceType: 'none', amount: 0, isDefault: true }, { choiceUuid: 'yes', label: 'With', priceType: 'per_piece', amount: 3 }] });
});

test('a wedding card order arrives with its card number, design, add-ons and price', async () => {
  // 200 x 44 = 8800, design 500, printing 700, packing 200, doori 600
  await cart().insertOne(webOrder({ lines: [line({ title: 'Box Wedding Card 001', itemUuid: CARD, design: { designUuid: 'd-ganesh', name: 'Ganesh', image: 'https://res.cloudinary.com/x/image/upload/g.jpg' },
    options: { qty: 200, selected: ['card', 'design', 'printing', 'packing'], addons: { 'o-doori': 'yes' } }, addons: ['Doori: With'], estimate: 10800, print: { notes: 'Red ribbon' } })] }));
  const [number] = await importNew();
  const order = await Orders.findOne({ Order_Number: number }).lean();
  expect(order).toMatchObject({ source: 'website', stage: 'new_design', orderMode: 'items', saleSubtotal: 10800, orderNote: 'Box Wedding Card 001 Ganesh x 200 (sanjusk.in SK-261229-AAAA)' });
  expect(order.Items[0]).toMatchObject({ Item: 'Box Wedding Card 001', Item_uuid: CARD, Quantity: 200, Rate: 54, Amount: 10800,
    priceChoice: { card: 'BOX:001', designName: 'Ganesh', quotedAmount: 10800, rateChanged: false } });
  expect(order.Items[0].Remark).toContain('Ganesh'); expect(order.Items[0].Remark).toContain('Doori: With'); expect(order.Items[0].Remark).toContain('Note: Red ribbon');
  expect(order.website).toMatchObject({ orderNumber: 'SK-261229-AAAA', mobile: '9000044444', notes: 'Call after 6', lines: [{ design: 'Ganesh', qty: 200, artwork: true }] });
  expect(JSON.stringify(order.website)).not.toContain('secret');
  expect(await Customers.findOne({ Customer_uuid: order.Customer_uuid }).lean()).toMatchObject({ Customer_name: 'Ravi Patil', Mobile_number: '9000044444', Customer_group: 'Customer' });
  expect((await cart().findOne({})).mis).toMatchObject({ orderNumber: number, orderUuid: order.Order_uuid, stage: 'new_design' });
});

test('an item priced by rate card keeps the price the customer saw, split from its add-ons', async () => {
  await cart().insertOne(webOrder({ lines: [line({ title: 'Visiting Card', itemUuid: VC, design: { designUuid: 'd-gold', name: 'Royal Gold', code: 'VC-2' }, options: { qty: 500, addons: { 'o-doori': 'yes' } }, addons: ['Doori: With'], estimate: 2500 }),
    line({ title: 'Flex Banner', itemUuid: 'gone', options: { qty: 2, width: 6, height: 3, sizeUnit: 'ft' }, estimate: 360 }),
    line({ title: 'Wedding Website Marigold', website: { invitationId: 'i' }, kind: 'wedding_website', options: { qty: 1 }, estimate: 0 })] }));
  const [number] = await importNew();
  const { Items: rows } = await Orders.findOne({ Order_Number: number }).lean();
  expect(rows.map((r) => [r.Item, r.Quantity, r.Amount])).toEqual([['Visiting Card', 500, 2500], ['Flex Banner', 2, 360], ['Wedding Website Marigold', 1, 0]]);
  expect(rows[0].priceChoice).toMatchObject({ baseRate: 2, addonsAmount: 1500, rateChanged: false, designName: 'Royal Gold' });
  expect(rows[1].Remark).toBe('6 x 3 ft');
});

test('an order is made once, even when two runs meet, and known customers are reused', async () => {
  await Customers.create({ Customer_uuid: 'c-1', Customer_name: 'Ravi (old customer)', Mobile_number: '919000044444', Customer_group: 'Customer' });
  await cart().insertOne(webOrder({ lines: [line({ title: 'Visiting Card', itemUuid: VC, options: { qty: 100 }, estimate: 200 })] }));
  const id = webOrder().orderUuid;
  const made = (await Promise.all([importOne(id), importOne(id)])).filter(Boolean);
  expect(made).toHaveLength(1);
  expect(await importNew()).toEqual([]);
  expect(await Orders.countDocuments()).toBe(1); expect(await Customers.countDocuments()).toBe(1);
  expect((await Orders.findOne().lean()).Customer_uuid).toBe('c-1');
});

test('finished, cancelled and very old website orders are left alone', async () => {
  const l = { lines: [line({ title: 'Visiting Card', itemUuid: VC, options: { qty: 100 }, estimate: 200 })] };
  await cart().insertMany([webOrder({ ...l, orderUuid: 'a', stage: 'cancelled' }), webOrder({ ...l, orderUuid: 'b', stage: 'delivered' }), webOrder({ ...l, orderUuid: 'c', createdAt: new Date(Date.now() - 60 * 86400000) })]);
  expect(await importNew()).toEqual([]);
});

test('MIS progress and total go to the website; the customer’s answer comes to MIS', async () => {
  await cart().insertOne(webOrder({ lines: [line({ title: 'Visiting Card', itemUuid: VC, options: { qty: 100 }, estimate: 200 })] }));
  const [number] = await importNew();
  await syncLinked();
  await Orders.updateOne({ Order_Number: number }, { $set: { stage: 'print', 'Items.0.Amount': 250, billStatus: 'paid' } });
  expect(await syncLinked()).toBe(1);
  let web = await cart().findOne({});
  expect(web).toMatchObject({ stage: 'printing', mis: { stage: 'print', amount: 250, paid: true } });
  expect(web.stageHistory.at(-1)).toMatchObject({ stage: 'printing', by: 'MIS' });
  expect(await syncLinked()).toBe(0);
  await cart().updateOne({}, { $set: { updatedAt: new Date(Date.now() + 1000), approvals: [{ kind: 'proof', decision: 'changes', note: 'Name is wrong', at: new Date() }] } });
  await syncLinked();
  expect((await Orders.findOne().lean()).website.news).toMatchObject([{ text: 'Customer asked to change the proof: Name is wrong' }]);
  web = await cart().findOne({}); expect(web.stage).toBe('printing');
});

test('without a mobile number the order waits on a shared customer until the number comes', async () => {
  await cart().insertOne(webOrder({ customer: undefined, lines: [line({ title: 'Visiting Card', itemUuid: VC, options: { qty: 100 }, estimate: 200 })] }));
  await importNew();
  const shared = await Customers.findOne().lean(); expect(shared.Customer_name).toMatch(/no mobile number/);
  await cart().updateOne({}, { $set: { customer: { name: 'Asha', mobile: '9111122222' } } });
  await syncLinked();
  const order = await Orders.findOne().lean();
  expect(await Customers.findOne({ Customer_uuid: order.Customer_uuid }).lean()).toMatchObject({ Customer_name: 'Asha', Mobile_number: '9111122222' });
});
