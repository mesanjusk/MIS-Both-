require('../helpers/mongoSetup');

const FOLDER = 'application/vnd.google-apps.folder';
let mockItems;
const mockDrive = { files: {} };
jest.mock('../../src/services/googleDriveOAuthService', () => ({ getAuthorizedDriveClient: async () => mockDrive }));

const Orders = require('../../src/repositories/order');
const Links = require('../../src/repositories/DesignFileLink');
const Archive = require('../../src/services/driveArchiveFolderService');
const { createEarlyPrintFolders, nameWithoutNumber } = require('../../src/services/earlyPrintFolderService');

let seq;
const add = (props) => {
  const id = props.id || `id${++seq}`;
  mockItems.set(id, { trashed: false, mimeType: 'image/x-coreldraw', ...props, id });
  return id;
};
const folder = (id, name, parent) => add({ id, name, mimeType: FOLDER, parents: [parent] });
const inside = (parent) => [...mockItems.values()].filter((f) => f.parents?.includes(parent));

beforeEach(async () => {
  process.env.DRIVE_DAILY_FOLDER_ID = 'daily';
  process.env.DRIVE_ARCHIVE_FOLDER_ID = 'archive';
  seq = 0;
  mockItems = new Map();
  Object.assign(mockDrive.files, {
    list: jest.fn(async ({ q }) => {
      const parent = q.match(/'([^']+)' in parents/)[1];
      const mime = q.match(/mimeType = '([^']+)'/)?.[1];
      return { data: { files: inside(parent).filter((f) => !f.trashed && (!mime || f.mimeType === mime)).map((f) => ({ ...f })) } };
    }),
    get: jest.fn(async ({ fileId }) => ({ data: { ...mockItems.get(fileId) } })),
    create: jest.fn(async ({ requestBody }) => ({ data: { id: add(requestBody), name: requestBody.name } })),
    update: jest.fn(async ({ fileId, requestBody }) => {
      const item = mockItems.get(fileId);
      const { appProperties, ...rest } = requestBody;
      Object.assign(item, rest);
      if (appProperties) {
        item.appProperties = Object.fromEntries(Object.entries({ ...item.appProperties, ...appProperties }).filter(([, v]) => v !== null));
      }
      return { data: { id: fileId } };
    }),
  });
  folder('daily', '0 Today', 'root');
  folder('ready', '4.Ready2Print', 'daily');
  folder('final', '5.Final', 'daily');
  folder('printing', '6.Printing', 'daily');
  add({ id: 'f1669', name: '1669 Sagrika Hotel VC.cdr', parents: ['final'] });
  await Orders.collection.insertMany([
    { Order_Number: 1669, Order_uuid: 'o1669', isTemporary: true },
    { Order_Number: 1670, Order_uuid: 'o1670', isTemporary: false },
  ]);
  await Links.create({ driveFileId: 'f1669', orderUuid: 'o1669', orderNumber: 1669 });
});

test('makes one folder in 6.Printing for a file waiting in 5.Final, once', async () => {
  add({ name: '1669 Sagrika Hotel VC back.cdr', parents: ['final'] });
  expect(await createEarlyPrintFolders(mockDrive)).toEqual(['1669 Sagrika Hotel VC']);
  expect(await createEarlyPrintFolders(mockDrive)).toEqual([]);
  expect(inside('printing').map((f) => f.name)).toEqual(['1669 Sagrika Hotel VC']);
  expect(inside('ready')).toEqual([]);
  expect((await Links.findOne({ driveFileId: 'f1669' }).lean()).printFolderId).toBe(inside('printing')[0].id);

  mockItems.delete(inside('printing')[0].id);
  expect(await createEarlyPrintFolders(mockDrive)).toEqual([]); // deleted by a person: stays deleted
});

test('skips confirmed, unknown, unnumbered, blank, backup and non-design files', async () => {
  mockItems.delete('f1669');
  ['1670 Done.cdr', '9999 No order.cdr', 'Loose.cdr', '1669.cdr', '1669 Job - Copy.cdr', '1669 Job.jpg']
    .forEach((name) => add({ name, parents: ['final'] }));
  expect(await createEarlyPrintFolders(mockDrive)).toEqual([]);
  expect(mockDrive.files.create).not.toHaveBeenCalled();
});

test('uses the folder staff already made by hand', async () => {
  folder('hand', '1669 Sagrika', 'printing');
  expect(await createEarlyPrintFolders(mockDrive)).toEqual([]);
  expect(inside('printing').map((f) => f.name)).toEqual(['1669 Sagrika']);
});

test('confirming in 0 Today renames the waiting folder instead of making a second one', async () => {
  await createEarlyPrintFolders(mockDrive);
  const early = inside('printing')[0];
  expect(Archive.isWaitingPrintFolder(early)).toBe(true);
  const result = await Archive.ensureOrderFolderBesideFile({ fileId: 'f1669', orderNumber: 1669, label: ['Anand', 'Sagrika Hotel'] });
  expect(result).toMatchObject({ orderFolderId: early.id, orderFolderName: '1669 Anand - Sagrika Hotel', created: false });
  expect(Archive.isWaitingPrintFolder(mockItems.get(early.id))).toBe(false);
  expect(mockItems.get(early.id).appProperties.misPrintFolder).toBe('1');
  expect(inside('archive')).toEqual([]);
});

test('confirming after the move to the date folder renames it there', async () => {
  await createEarlyPrintFolders(mockDrive);
  const early = inside('printing')[0];
  folder('month', '12 December 2026', 'archive');
  folder('date', '24.12.2026', 'month');
  folder('dFinal', 'Final', 'date');
  folder('dPrinting', 'Printing', 'date');
  mockItems.get('f1669').parents = ['dFinal'];
  mockItems.get(early.id).parents = ['dPrinting'];
  await Archive.ensureOrderFolderBesideFile({ fileId: 'f1669', orderNumber: 1669, label: [null, 'Sagrika Hotel'] });
  expect(inside('dPrinting').map((f) => f.name)).toEqual(['1669 Sagrika Hotel']);
});

test('a folder renamed by a person keeps its name on confirm', async () => {
  await createEarlyPrintFolders(mockDrive);
  const early = inside('printing')[0];
  mockItems.get(early.id).name = '1669 urgent Sagrika';
  await Archive.ensureOrderFolderBesideFile({ fileId: 'f1669', orderNumber: 1669, label: ['Anand', 'Sagrika Hotel'] });
  expect(mockItems.get(early.id).name).toBe('1669 urgent Sagrika');
});

test('a confirm at the same moment never makes a second folder', async () => {
  await Promise.all([
    Archive.ensureEarlyOrderFolder(mockDrive, 'printing', 1669, 'Sagrika VC'),
    Archive.ensureOrderFolderInPrinting(mockDrive, 'printing', 1669, 'Sagrika Hotel'),
  ]);
  expect(inside('printing').map((f) => f.name)).toEqual(['1669 Sagrika Hotel']);
});

test('without a waiting folder, confirming in 0 Today still uses the archive as before', async () => {
  const result = await Archive.ensureOrderFolderBesideFile({ fileId: 'f1669', orderNumber: 1669, label: 'Sagrika' });
  expect(result.created).toBe(true);
  expect(inside('printing')).toEqual([]);
});

test('long names are cut to what Drive accepts, never through a character', async () => {
  const made = await Archive.ensureEarlyOrderFolder(mockDrive, 'printing', 1671, 'विवाह पत्रिका '.repeat(20));
  expect(Buffer.byteLength(made.name)).toBeLessThanOrEqual(100);
  expect(Archive.isWaitingPrintFolder(mockItems.get(made.id))).toBe(true);
  expect(nameWithoutNumber('1669 - Sagrika VC.cdr')).toBe('Sagrika VC');
});
