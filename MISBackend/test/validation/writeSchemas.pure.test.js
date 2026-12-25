const schemas = require('../../src/validation/writeSchemas');

const ok = (schema, body) => schema.safeParse(body).success;

test('valid bodies pass through unchanged, unknown fields included', () => {
  const body = {
    Customer_uuid: 'c1', Items: [{ Item: 'Card', Rate: '₹1,200' }], dueDate: null, Delivery_Date: '',
    createdAt: '2026-12-01', somethingNew: { nested: true },
  };
  expect(schemas.order.parse(body)).toEqual(body);
});

test('missing and null fields are left for the handler to judge', () => {
  for (const schema of Object.values(schemas)) expect(ok(schema, {})).toBe(true);
  expect(ok(schemas.order, { Items: null, Steps: null, stage: null })).toBe(true);
  expect(ok(schemas.customer, { Mobile_number: 9999999999, Opening_balance: '' })).toBe(true);
});

test('the journal may be an array or the JSON string a multipart form sends', () => {
  expect(ok(schemas.transaction, { Journal_entry: '[{"Amount":1}]' })).toBe(true);
  expect(ok(schemas.transaction, { Journal_entry: [{ Amount: 1 }] })).toBe(true);
  expect(ok(schemas.transaction, { Journal_entry: { Amount: 1 } })).toBe(false);
});

test.each([
  ['order', { Customer_uuid: { a: 1 } }],
  ['order', { Items: 'x' }],
  ['order', { Items: Array(501).fill({}) }],
  ['order', { dueDate: 'soon' }],
  ['orderDelivery', { extraCharges: [1] }],
  ['transaction', { Transaction_date: 'not a date' }],
  ['customer', { Opening_balance: '12abc' }],
  ['customer', { Customer_name: ['x'] }],
  ['openingBalance', { amount: true }],
])('%s rejects %j', (name, body) => {
  expect(ok(schemas[name], body)).toBe(false);
});
