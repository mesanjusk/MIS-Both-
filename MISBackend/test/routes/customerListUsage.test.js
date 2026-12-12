require('../helpers/mongoSetup');

jest.mock('../../src/middleware/auth', () => ({
  requireAuth: (req, _res, next) => { req.user = { userGroup: 'Admin User' }; next(); },
}));

const express = require('express');
const request = require('supertest');
const { v4: uuid } = require('uuid');
const Customer = require('../../src/repositories/customer');
const Order = require('../../src/repositories/order');
const Transaction = require('../../src/repositories/transaction');
const customerRoutes = require('../../src/routes/Customer');

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/customers', customerRoutes);
  return a;
}

async function seed() {
  const ids = { order: uuid(), txCustomer: uuid(), journal: uuid(), unused: uuid() };
  for (const [key, id] of Object.entries(ids)) {
    await Customer.collection.insertOne({ Customer_uuid: id, Customer_name: `C-${key}`, Customer_group: 'Retail' });
  }
  await Order.collection.insertOne({ Order_uuid: uuid(), Customer_uuid: ids.order });
  await Transaction.collection.insertOne({ Transaction_uuid: uuid(), Customer_uuid: ids.txCustomer, Journal_entry: [] });
  await Transaction.collection.insertOne({
    Transaction_uuid: uuid(),
    Journal_entry: [{ Account_id: ids.journal, Type: 'Debit', Amount: 10 }, { Account_id: 'Cash', Type: 'Credit', Amount: 10 }],
  });
  return ids;
}

describe('customer list "in use" flags (distinct queries)', () => {
  test('GetCustomersList flags customers used by orders, transactions or journal lines', async () => {
    const ids = await seed();
    const res = await request(app()).get('/api/customers/GetCustomersList');
    expect(res.status).toBe(200);
    const used = Object.fromEntries(res.body.result.map((c) => [c.Customer_uuid, c.isUsed]));
    expect(used).toEqual({ [ids.order]: true, [ids.txCustomer]: true, [ids.journal]: true, [ids.unused]: false });
  });

  test('GetLinkedCustomerIds returns the same set', async () => {
    const ids = await seed();
    const res = await request(app()).get('/api/customers/GetLinkedCustomerIds');
    expect(res.status).toBe(200);
    expect(res.body.linkedCustomerIds).toEqual(expect.arrayContaining([ids.order, ids.txCustomer, ids.journal]));
    expect(res.body.linkedCustomerIds).not.toContain(ids.unused);
  });

  test('GetCustomerReport keeps isUsed', async () => {
    const ids = await seed();
    const res = await request(app()).get('/api/customers/GetCustomerReport');
    expect(res.status).toBe(200);
    const row = res.body.result.find((c) => c.Customer_uuid === ids.unused);
    expect(row.isUsed).toBe(false);
  });
});
