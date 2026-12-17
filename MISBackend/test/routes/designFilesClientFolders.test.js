// My Computer → 3 Clients listing. Drive and the client-folder service are mocked.
const express = require('express');
const request = require('supertest');

jest.mock('../../src/middleware/auth', () => ({
  requireAuth: (req, _res, next) => { req.user = { userName: 'Tester', userGroup: 'Office User' }; next(); },
}));

const ROOT = 'clientsRoot0000';
const ACME = 'acmeFolder00000';
const OTHER = 'otherFolder0000';
const mockDrive = { files: { get: jest.fn(), list: jest.fn() } };
jest.mock('../../src/services/googleDriveOAuthService', () => ({
  getAuthorizedDriveClient: jest.fn(async () => mockDrive),
}));
const mockClientFolders = { status: jest.fn(), syncConfirmedFile: jest.fn() };
jest.mock('../../src/services/driveClientFolderService', () => mockClientFolders);

const router = require('../../src/routes/DesignFiles');
const app = express();
app.use(express.json());
app.use(router);

const folders = {
  [ACME]: { id: ACME, name: 'Acme Cards', mimeType: 'application/vnd.google-apps.folder', parents: [ROOT] },
  [OTHER]: { id: OTHER, name: 'Private', mimeType: 'application/vnd.google-apps.folder', parents: ['somewhereElse'] },
  somewhereElse: { id: 'somewhereElse', name: 'Elsewhere', mimeType: 'application/vnd.google-apps.folder', parents: [] },
};

beforeEach(() => {
  jest.clearAllMocks();
  mockClientFolders.status.mockResolvedValue({ clientsFolderId: ROOT });
  mockDrive.files.get.mockImplementation(async ({ fileId }) => ({ data: folders[fileId] }));
  mockDrive.files.list.mockImplementation(async ({ q }) => ({
    data: {
      files: q.startsWith(`'${ROOT}'`)
        ? [
          { id: ACME, name: 'Acme Cards', mimeType: 'application/vnd.google-apps.folder' },
          { id: 'b', name: 'Bright Prints', mimeType: 'application/vnd.google-apps.folder' },
        ]
        : [
          { id: 's1', name: '2810 Acme Cards.cdr', mimeType: 'application/vnd.google-apps.shortcut', shortcutDetails: { targetId: 'real2810', targetMimeType: 'application/octet-stream' } },
          { id: 's2', name: 'Some folder link', mimeType: 'application/vnd.google-apps.shortcut', shortcutDetails: { targetId: 'f9', targetMimeType: 'application/vnd.google-apps.folder' } },
        ],
    },
  }));
});

test('lists the customer folders in 3 Clients', async () => {
  const res = await request(app).get('/client-folders');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ configured: true, path: [], files: [] });
  expect(res.body.folders.map((f) => f.name)).toEqual(['Acme Cards', 'Bright Prints']);
});

test('a customer folder lists its files with the real file id (not the shortcut)', async () => {
  const res = await request(app).get('/client-folders').query({ folderId: ACME });
  expect(res.status).toBe(200);
  expect(res.body.path).toEqual([{ id: ACME, name: 'Acme Cards' }]);
  expect(res.body.files).toEqual([expect.objectContaining({ fileId: 'real2810', fileName: '2810 Acme Cards.cdr', shortcut: true })]);
  expect(res.body.folders).toEqual([]); // folder shortcuts would lead outside 3 Clients
});

test('a folder outside 3 Clients cannot be listed', async () => {
  const res = await request(app).get('/client-folders').query({ folderId: OTHER });
  expect(res.status).toBe(404);
  expect(mockDrive.files.list).not.toHaveBeenCalled();
});

test('rejects a malformed folder id', async () => {
  const res = await request(app).get('/client-folders').query({ folderId: "x' or '1'='1" });
  expect(res.status).toBe(400);
});

test('says when 3 Clients is not set up', async () => {
  mockClientFolders.status.mockResolvedValue({ clientsFolderId: null });
  const res = await request(app).get('/client-folders');
  expect(res.body).toMatchObject({ success: true, configured: false });
});
