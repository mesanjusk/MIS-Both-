const { readDatabaseRoom } = require('../../src/services/databaseRoomService');

function cluster(databases, { canList = true } = {}) {
  const touched = [];
  const client = {
    db: (name) => ({
      databaseName: name,
      listCollections: () => ({ toArray: async () => databases[name].map((n) => ({ name: n, type: 'collection' })) }),
      command: async (cmd) => {
        touched.push(Object.keys(cmd)[0]);
        if (cmd.listDatabases) {
          if (!canList) throw new Error('not authorized');
          return { databases: Object.keys(databases).map((n) => ({ name: n })) };
        }
        return { objects: 5, dataSize: 3 * 1048576 };
      },
    }),
  };
  return { touched, connection: { getClient: () => client, db: { databaseName: 'MISSK' } } };
}

test('counts every database and names the collections MIS still lacks', async () => {
  const { connection, touched } = cluster({ admin: ['system.users'], MISSK: ['items', 'orders'], old: ['a', 'b', 'c'] });
  const room = await readDatabaseRoom(connection, ['items', 'item_designs', 'item_designs']);
  expect(room).toMatchObject({ database: 'MISSK', total: 5, complete: true, missing: ['item_designs'] });
  expect(room.databases.map((d) => [d.name, d.count, d.documents, d.mb])).toEqual([['MISSK', 2, 5, 3], ['old', 3, 5, 3]]);
  expect(new Set(touched)).toEqual(new Set(['listDatabases', 'dbStats'])); // reads only
});

test('a login that cannot list databases still reports its own', async () => {
  const { connection } = cluster({ MISSK: ['items'], old: ['a'] }, { canList: false });
  expect(await readDatabaseRoom(connection, ['items'])).toMatchObject({ total: 1, complete: false, missing: [] });
});
