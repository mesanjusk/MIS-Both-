// Accounting writes on a replica set — the topology production uses, and the
// only one where MongoDB transactions exist. The rest of the suite runs on a
// standalone server and so covers the non-transactional path.
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const Transaction = require('../../src/repositories/transaction');
const Accounts = require('../../src/repositories/accounts');
const registry = require('../../src/services/accountRegistry');
const posting = require('../../src/services/accountingPostingService');
const { replaceOpeningBalance } = require('../../src/services/openingBalancePostingService');
const { atomically } = require('../../src/utils/atomically');

let replSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await Promise.all([Transaction.init(), Accounts.init()]);
}, 60000);

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
  registry.invalidateCache();
});

afterAll(async () => {
  await mongoose.disconnect();
  await replSet?.stop();
});

const balanceOf = async (name) => (await Accounts.findOne({ Account_name: name }).lean())?.Balance;
const sale = (extra = {}) => posting.postBalancedTransaction({
  amount: 100, debitAccount: 'Cash', creditAccount: 'Sales', description: 'Sale', ...extra,
});
const failBalances = () => jest.spyOn(Accounts, 'bulkWrite').mockRejectedValueOnce(new Error('balance write failed'));

test('a posting and its balances are saved together', async () => {
  await sale();
  expect(await Transaction.countDocuments()).toBe(1);
  expect(await balanceOf('Cash')).toBe(100);
  expect(await balanceOf('Sales')).toBe(100);
});

test('a posting is rolled back when the balances cannot be written', async () => {
  failBalances();
  await expect(sale()).rejects.toThrow('balance write failed');
  expect(await Transaction.countDocuments()).toBe(0);
  expect(await balanceOf('Cash')).toBe(0);
});

test('a balance movement is rolled back when a later write fails', async () => {
  await sale();
  const line = { Account_id: await registry.getUuid('Cash'), Type: 'Debit', Amount: 50 };
  await expect(atomically(async () => {
    await registry.updateBalancesForJournal([line]);
    throw new Error('crash');
  })).rejects.toThrow('crash');
  expect(await balanceOf('Cash')).toBe(100);
});

test('an edited posting keeps its old journal when the balances cannot be written', async () => {
  const edit = (amount) => posting.upsertBalancedTransaction({
    amount, debitAccount: 'Cash', creditAccount: 'Sales', description: 'Job', source: 'test:job',
  });
  await edit(100);
  failBalances();
  await expect(edit(250)).rejects.toThrow('balance write failed');
  expect((await Transaction.findOne().lean()).Total_Debit).toBe(100);
  expect(await balanceOf('Cash')).toBe(100);

  await edit(250);
  expect((await Transaction.findOne().lean()).Total_Debit).toBe(250);
  expect(await balanceOf('Cash')).toBe(250);
});

test('a deleted posting comes back when its balances cannot be reversed', async () => {
  const { transaction } = await sale();
  const query = { Transaction_uuid: transaction.Transaction_uuid };
  failBalances();
  await expect(posting.reverseAndDeleteTransaction(query)).rejects.toThrow('balance write failed');
  expect(await Transaction.countDocuments()).toBe(1);

  await posting.reverseAndDeleteTransaction(query);
  expect(await Transaction.countDocuments()).toBe(0);
  expect(await balanceOf('Cash')).toBe(0);
});

test('concurrent postings to the same account are all counted', async () => {
  await sale();
  await Promise.all(Array.from({ length: 8 }, () => sale()));
  expect(await Transaction.countDocuments()).toBe(9);
  expect(await balanceOf('Cash')).toBe(900);
});

test('a failed replacement leaves the previous opening balance in place', async () => {
  const { transaction } = await sale();
  const existing = [await Transaction.findById(transaction._id).lean()];
  await expect(replaceOpeningBalance({
    existing,
    replacement: { Description: 'Invalid: no journal', Journal_entry: [] },
  })).rejects.toThrow();
  expect(await Transaction.countDocuments()).toBe(1);
  expect(await balanceOf('Cash')).toBe(100);
});

describe('through the transaction routes', () => {
  const express = require('express');
  const request = require('supertest');
  const jwt = require('jsonwebtoken');
  const Users = require('../../src/repositories/users');
  const TransactionAudit = require('../../src/repositories/transactionAudit');
  let app; let auth; let body;

  beforeEach(async () => {
    process.env.ACCESS_TOKEN_SECRET = 'test-secret';
    const user = await Users.create({
      User_uuid: 'u1', User_name: 'Owner', Password: 'x', Mobile_number: '9999999999', User_group: 'Owner', Amount: 0,
    });
    auth = `Bearer ${jwt.sign({ id: user._id, sv: 0 }, 'test-secret')}`;
    app = express();
    app.use(express.json());
    app.use('/t', require('../../src/routes/Transaction'));
    body = {
      Description: 'Receipt', Transaction_date: '2026-12-01', Payment_mode: 'Cash',
      Journal_entry: [
        { Account_id: await registry.getUuid('Cash'), Type: 'Debit', Amount: 100 },
        { Account_id: await registry.getUuid('Sales'), Type: 'Credit', Amount: 100 },
      ],
    };
  });

  const withAmount = (Amount) => ({ ...body, Journal_entry: body.Journal_entry.map((l) => ({ ...l, Amount })) });

  test('create, edit and delete keep the ledger, balances and audit trail in step', async () => {
    const created = await request(app).post('/t/addTransaction').set('Authorization', auth).send(body);
    expect(created.status).toBe(201);
    const url = `/t/${created.body.result.Transaction_uuid}`;

    expect((await request(app).put(url).set('Authorization', auth).send(withAmount(175))).status).toBe(200);
    expect(await balanceOf('Cash')).toBe(175);

    expect((await request(app).delete(url).set('Authorization', auth)).status).toBe(200);
    expect(await balanceOf('Cash')).toBe(0);
    expect((await TransactionAudit.find().lean()).map((a) => a.action).sort()).toEqual(['create', 'delete', 'edit']);
  });

  test('a failed create, edit or delete changes nothing', async () => {
    failBalances();
    expect((await request(app).post('/t/addTransaction').set('Authorization', auth).send(body)).status).toBe(500);
    expect(await Transaction.countDocuments()).toBe(0);
    expect(await TransactionAudit.countDocuments()).toBe(0);

    const created = await request(app).post('/t/addTransaction').set('Authorization', auth).send(body);
    const url = `/t/${created.body.result.Transaction_uuid}`;
    failBalances();
    expect((await request(app).put(url).set('Authorization', auth).send(withAmount(175))).status).toBe(500);
    failBalances();
    expect((await request(app).delete(url).set('Authorization', auth)).status).toBe(500);

    expect((await Transaction.findOne().lean()).Total_Debit).toBe(100);
    expect(await balanceOf('Cash')).toBe(100);
    expect(await TransactionAudit.countDocuments()).toBe(1);
  });
});
