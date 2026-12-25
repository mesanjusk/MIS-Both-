/**
 * atomically(work) — run several MongoDB writes as one all-or-nothing unit.
 *
 * A posting is a transaction row AND the movement it makes on the account
 * balances. Written separately, a crash in between leaves the two disagreeing.
 *
 *   await atomically(async ({ transactional }) => { ...writes... });
 *
 * Every Mongoose operation awaited inside `work` joins the database transaction
 * by itself (transactionAsyncLocalStorage), so call sites do not pass a session.
 *
 * Rules for `work`:
 *   - it can be RETRIED after a write conflict, so it must do database work only:
 *     no WhatsApp message, upload, or number allocation inside;
 *   - await operations one at a time — a session cannot run them in parallel;
 *   - when `transactional` is true never swallow a database error: the server has
 *     already aborted the transaction, so it must reach this function.
 *
 * MongoDB offers transactions only on a replica set (Atlas always is one). On a
 * standalone server, such as a developer's local mongod, `work` runs without
 * one and `transactional` is false.
 */
const mongoose = require('mongoose');
const logger = require('./logger');

mongoose.set('transactionAsyncLocalStorage', true);

// Keyed by client, so a reconnect to a different server is detected afresh.
const supportByClient = new WeakMap();

async function supportsTransactions() {
  const { connection } = mongoose;
  if (connection.readyState !== 1) return false;

  const client = connection.getClient();
  if (!supportByClient.has(client)) {
    const hello = await connection.db.admin().command({ hello: 1 });
    const supported = Boolean(hello.setName) || hello.msg === 'isdbgrid';
    if (!supported) {
      logger.warn('MongoDB is not a replica set: accounting writes run without transactions');
    }
    supportByClient.set(client, supported);
  }
  return supportByClient.get(client);
}

async function atomically(work) {
  // Already inside one: join it rather than opening a second.
  if (mongoose.transactionAsyncLocalStorage?.getStore()?.session) {
    return work({ transactional: true });
  }
  if (!(await supportsTransactions())) return work({ transactional: false });

  let result;
  await mongoose.connection.transaction(async () => {
    result = await work({ transactional: true });
  });
  return result;
}

module.exports = { atomically };
