const { inventoryDatabaseIndexes, describeIndex } = require('../../src/services/databaseIndexInventory');

function fakeDb(collections, { statsRefused = false } = {}) {
  const calls = [];
  return {
    calls,
    databaseName: 'staging_copy',
    listCollections: () => ({ toArray: async () => Object.keys(collections).map((name) => ({ name })) }),
    command: async (cmd) => {
      calls.push(Object.keys(cmd)[0]);
      if (statsRefused) throw Object.assign(new Error('not authorized'), { codeName: 'Unauthorized' });
      return { count: collections[cmd.collStats].count, size: 1000, avgObjSize: 100, storageSize: 2000, totalIndexSize: 300 };
    },
    collection: (name) => ({
      listIndexes: () => ({ toArray: async () => collections[name].indexes }),
      estimatedDocumentCount: async () => collections[name].count,
      // Any write would be a bug in a read-only inventory.
      createIndex: () => { throw new Error('write attempted'); },
      updateOne: () => { throw new Error('write attempted'); },
    }),
  };
}

const sample = {
  customers: { count: 12, indexes: [
    { name: '_id_', key: { _id: 1 } },
    { name: 'Mobile_number_1', key: { Mobile_number: 1 }, unique: true, sparse: true },
  ] },
  listings: { count: 0, indexes: [{ name: '_id_', key: { _id: 1 } }] },
};

describe('database index inventory (read-only)', () => {
  test('reports live index flags and sizes for watched collections', async () => {
    const report = await inventoryDatabaseIndexes(fakeDb(sample), { watched: ['customers', 'items'] });
    expect(report.database).toBe('staging_copy');
    expect(report.collections.items).toBeNull();
    expect(report.collections.customers.count).toBe(12);
    expect(report.collections.customers.indexes[1]).toEqual({
      name: 'Mobile_number_1', key: { Mobile_number: 1 }, unique: true, sparse: true,
    });
  });

  test('flags website collections that already exist in the MIS database', async () => {
    const report = await inventoryDatabaseIndexes(fakeDb(sample), { watched: [] });
    expect(report.websiteCollectionsFoundInThisDatabase).toEqual(['listings']);
  });

  test('falls back to counts when collStats is refused', async () => {
    const report = await inventoryDatabaseIndexes(fakeDb(sample, { statsRefused: true }), { watched: ['customers'] });
    expect(report.collections.customers).toMatchObject({ count: 12, statsUnavailable: true });
  });

  test('describeIndex keeps only safe option flags', () => {
    expect(describeIndex({ v: 2, name: 'a_1', key: { a: 1 }, background: true })).toEqual({ name: 'a_1', key: { a: 1 } });
  });
});
