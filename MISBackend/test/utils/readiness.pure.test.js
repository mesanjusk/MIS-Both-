const { getReadiness } = require('../../src/utils/readiness');

const connection = (readyState, ping) => ({ readyState, db: { admin: () => ({ ping }) } });

afterEach(() => jest.useRealTimers());

test('ready when connected and the database replies', async () => {
  expect(await getReadiness(connection(1, async () => ({ ok: 1 })))).toBe(true);
});

test('not ready when disconnected or when the ping fails', async () => {
  expect(await getReadiness(connection(0))).toBe(false);
  expect(await getReadiness(connection(1, async () => { throw new Error('down'); }))).toBe(false);
});

test('not ready when the database does not reply in time', async () => {
  jest.useFakeTimers();
  const result = getReadiness(connection(1, () => new Promise(() => {})));
  await jest.advanceTimersByTimeAsync(3000);
  expect(await result).toBe(false);
});
