const { activityEntry } = require('../../src/middleware/dashboardActivity');
const user = { id: '123', userName: 'Staff', userGroup: 'Office User' };
test('logs verified identity and route template but no raw IDs, query or body', () => {
  const entry = activityEntry({ originalUrl: '/api/orders/secret-id?token=secret', method: 'PATCH', user, route: { path: '/:id' }, body: { password: 'secret' } }, 200, 15);
  expect(entry).toMatchObject({ actorId: '123', actorName: 'Staff', route: '/api/orders/:id', outcome: 'success' });
  expect(JSON.stringify(entry)).not.toContain('secret');
});
test('login failure with legacy 200 is still failed; unidentified other traffic ignored', () => {
  expect(activityEntry({ originalUrl: '/api/users/login', method: 'POST' }, 200, 5).outcome).toBe('failed');
  expect(activityEntry({ originalUrl: '/api/users/login', method: 'POST', user, auditLogin: 'success' }, 200, 5).outcome).toBe('success');
  expect(activityEntry({ originalUrl: '/api/orders', method: 'GET' }, 401, 5)).toBeNull();
});
test('page and aborted request recorded', () => {
  expect(activityEntry({ originalUrl: '/api/activity-log/page', method: 'POST', user, auditPage: '/home' }, 204, 5)).toMatchObject({ method: 'PAGE', route: '/home' });
  expect(activityEntry({ originalUrl: '/api/orders', method: 'GET', user }, 499, 5, true).outcome).toBe('aborted');
});
