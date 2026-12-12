// In-memory fake of the few driver calls the startup copy uses, so the copy
// rules can be checked without a MongoDB server.
function makeFakeDb(initial = {}, { capOnCreate = false } = {}) {
  const store = new Map(Object.entries(initial).map(([k, rows]) => [k, rows.map((r) => ({ ...r }))]));
  let capped = capOnCreate;

  const collection = (name) => ({
    async *find() { for (const row of store.get(name) || []) yield { ...row }; },
    async findOne(filter) {
      return (store.get(name) || []).find((r) => Object.entries(filter).every(([k, v]) => r[k] === v)) || null;
    },
    async bulkWrite(ops) {
      if (!store.has(name)) store.set(name, []);
      const rows = store.get(name);
      let upsertedCount = 0;
      for (const { updateOne } of ops) {
        if (rows.some((r) => String(r._id) === String(updateOne.filter._id))) continue;
        rows.push({ _id: updateOne.filter._id, ...updateOne.update.$setOnInsert });
        upsertedCount += 1;
      }
      return { upsertedCount };
    },
    async updateOne(filter, update) {
      if (!store.has(name)) store.set(name, []);
      const rows = store.get(name);
      let row = rows.find((r) => r.key === filter.key);
      if (!row) { row = { ...update.$setOnInsert, value: {} }; rows.push(row); }
      for (const [path, value] of Object.entries(update.$set || {})) {
        const [, ...rest] = path.split('.');
        const sourceName = rest.slice(1).join('.');
        row.value.sources = { ...(row.value.sources || {}), [sourceName]: value };
      }
    },
    async drop() { store.delete(name); },
  });

  return {
    store,
    collection,
    async createCollection(name) {
      if (capped) {
        capped = false;
        const err = new Error('cannot create a new collection -- already using 100 collections of 100');
        throw err;
      }
      if (!store.has(name)) store.set(name, []);
    },
    listCollections() {
      return { toArray: async () => [...store.keys()].map((n) => ({ name: n })) };
    },
  };
}

function loadService(db) {
  jest.resetModules();
  jest.doMock('mongoose', () => ({ connection: { db } }));
  return require('../../src/services/collectionConsolidationService');
}

describe('collectionConsolidationService', () => {
  test('copies each source into its shared collection with the type key, leaving sources intact', async () => {
    const db = makeFakeDb({
      customergroups: [{ _id: 'c1', Customer_group: 'Retail' }],
      ' taskgroups': [{ _id: 't1', Task_group: 'Design', Id: 1 }],
      operationsAuditLogs: [{ _id: 'o1', action: 'edit', entityType: 'user' }],
    });
    const { ensureConsolidatedCollections } = loadService(db);

    const result = await ensureConsolidatedCollections();

    expect(result.complete).toBe(true);
    expect(db.store.get('lookups')).toEqual(expect.arrayContaining([
      { _id: 'c1', Customer_group: 'Retail', lookupType: 'customergroup' },
      { _id: 't1', Task_group: 'Design', Id: 1, lookupType: 'taskgroup' },
    ]));
    expect(db.store.get('audit_logs')).toEqual([{ _id: 'o1', action: 'edit', entityType: 'user', logKind: 'operations' }]);
    expect(db.store.get('customergroups')).toHaveLength(1);
  });

  test('never overwrites a row already in the target', async () => {
    const db = makeFakeDb({
      customergroups: [{ _id: 'c1', Customer_group: 'Old name' }],
      lookups: [{ _id: 'c1', Customer_group: 'Renamed after deploy', lookupType: 'customergroup' }],
    });
    const { ensureConsolidatedCollections } = loadService(db);
    await ensureConsolidatedCollections();
    expect(db.store.get('lookups')).toEqual([{ _id: 'c1', Customer_group: 'Renamed after deploy', lookupType: 'customergroup' }]);
  });

  test('copies a source only once, so a later deletion is not undone on restart', async () => {
    const db = makeFakeDb({ priorities: [{ _id: 'p1', Priority_name: 'High' }] });
    const { ensureConsolidatedCollections } = loadService(db);
    await ensureConsolidatedCollections();
    db.store.set('lookups', []); // admin deleted it from the new collection
    const second = await ensureConsolidatedCollections();
    expect(second).toEqual({ complete: true, copied: {} });
    expect(db.store.get('lookups')).toEqual([]);
  });

  test('at the collection cap, drops only the unread legacy collections and retries', async () => {
    const db = makeFakeDb({
      usergroups: [{ _id: 'u1', User_group: 'Admin User' }],
      oauthstates: [{ _id: 'x' }],
      vendorworks: [{ _id: 'v' }],
    }, { capOnCreate: true });
    const { ensureConsolidatedCollections } = loadService(db);
    const result = await ensureConsolidatedCollections();
    expect(result.complete).toBe(true);
    expect(db.store.has('oauthstates')).toBe(false);
    expect(db.store.has('vendorworks')).toBe(true);
    expect(db.store.get('lookups')).toEqual([{ _id: 'u1', User_group: 'Admin User', lookupType: 'usergroup' }]);
  });

  test('recognises the provider collection-limit error', () => {
    const { isCollectionLimitError } = loadService(makeFakeDb());
    expect(isCollectionLimitError(new Error('cannot create a new collection -- already using 500 collections of 500'))).toBe(true);
    expect(isCollectionLimitError(new Error('E11000 duplicate key'))).toBe(false);
  });
});
